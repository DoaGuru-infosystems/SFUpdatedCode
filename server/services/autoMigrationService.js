/**
 * autoMigrationService.js
 *
 * Automatically verifies and runs all pending database schema migrations on server startup.
 * - Idempotent: safe to run multiple times without data loss or duplicate key errors.
 * - Tracks applied migrations in `schema_migrations` table.
 * - Ensures that every required table, column, and unique index exists.
 */

const { db } = require("../config/db");

function query(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.query(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows);
    });
  });
}

async function safeRun(sql, desc) {
  try {
    await query(sql);
  } catch (err) {
    const benignCodes = [
      "ER_DUP_FIELDNAME",
      "ER_DUP_KEYNAME",
      "ER_TABLE_EXISTS_ERROR",
      "ER_CANT_DROP_FIELD_OR_KEY",
    ];
    if (
      benignCodes.includes(err.code) ||
      err.errno === 1060 ||
      err.errno === 1061 ||
      err.errno === 1050 ||
      err.errno === 1091
    ) {
      return;
    }
    console.warn(`[AutoMigrate] Warning during "${desc}":`, err.message);
  }
}

async function hasColumn(table, column) {
  try {
    const rows = await query(`SHOW COLUMNS FROM \`${table}\` LIKE ?`, [column]);
    return rows && rows.length > 0;
  } catch {
    return false;
  }
}

async function hasTable(table) {
  try {
    const rows = await query(`SHOW TABLES LIKE ?`, [table]);
    return rows && rows.length > 0;
  } catch {
    return false;
  }
}

async function hasIndex(table, indexName) {
  try {
    const rows = await query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = ?`, [indexName]);
    return rows && rows.length > 0;
  } catch {
    return false;
  }
}

const migrations = [
  {
    name: "001_re_integration_tables",
    run: async () => {
      await safeRun(`
        CREATE TABLE IF NOT EXISTS re_synced_projects (
          id INT(11) NOT NULL AUTO_INCREMENT,
          project_id INT(11) NOT NULL,
          re_proforma_id INT(11) NOT NULL,
          re_idempotency_key VARCHAR(255) NOT NULL,
          client_name VARCHAR(255) DEFAULT NULL,
          start_date DATE DEFAULT NULL,
          end_date DATE DEFAULT NULL,
          is_active TINYINT(1) DEFAULT 1,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uq_proforma (re_proforma_id),
          UNIQUE KEY uq_idempotency (re_idempotency_key),
          KEY fk_rsp_project (project_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
      `, "Create re_synced_projects");

      await safeRun(`
        CREATE TABLE IF NOT EXISTS project_owners (
          id INT(11) NOT NULL AUTO_INCREMENT,
          project_id INT(11) NOT NULL,
          employee_id INT(11) NOT NULL,
          assigned_by INT(11) NOT NULL,
          status ENUM('active','removed') DEFAULT 'active',
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uq_proj_emp (project_id, employee_id),
          KEY fk_po_project (project_id),
          KEY fk_po_employee (employee_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
      `, "Create project_owners");

      await safeRun(`
        CREATE TABLE IF NOT EXISTS task_owners (
          id INT(11) NOT NULL AUTO_INCREMENT,
          project_id INT(11) NOT NULL,
          sf_task_id VARCHAR(50) DEFAULT NULL,
          re_item_name VARCHAR(255) NOT NULL,
          category VARCHAR(100) DEFAULT NULL,
          description TEXT DEFAULT NULL,
          quantity INT(11) DEFAULT NULL,
          status ENUM('pending','in_progress','completed') DEFAULT 'pending',
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY fk_to_project (project_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
      `, "Create task_owners");

      await safeRun(`
        UPDATE task_owners SET sf_task_id = CONCAT('SF-T', id) WHERE sf_task_id IS NULL;
      `, "Back-fill sf_task_id");
    },
  },
  {
    name: "002_add_gm_role",
    run: async () => {
      if (await hasTable("admin_users")) {
        await safeRun(`
          ALTER TABLE admin_users MODIFY COLUMN role ENUM('admin','manager','gm') NOT NULL DEFAULT 'manager';
        `, "Add gm role to admin_users");
      }
    },
  },
  {
    name: "003_task_owners_assignment",
    run: async () => {
      if (await hasTable("task_owners")) {
        if (!(await hasColumn("task_owners", "category"))) {
          await safeRun("ALTER TABLE task_owners ADD COLUMN category VARCHAR(100) DEFAULT NULL", "Add category to task_owners");
        }
        if (!(await hasColumn("task_owners", "employee_id"))) {
          await safeRun("ALTER TABLE task_owners ADD COLUMN employee_id INT(11) DEFAULT NULL", "Add employee_id to task_owners");
        }
        if (!(await hasColumn("task_owners", "assigned_by"))) {
          await safeRun("ALTER TABLE task_owners ADD COLUMN assigned_by INT(11) DEFAULT NULL", "Add assigned_by to task_owners");
        }
        if (!(await hasColumn("task_owners", "deadline"))) {
          await safeRun("ALTER TABLE task_owners ADD COLUMN deadline DATE DEFAULT NULL", "Add deadline to task_owners");
        }
      }
    },
  },
  {
    name: "004_link_tasks_to_task_owners",
    run: async () => {
      if (await hasTable("tasks") && !(await hasColumn("tasks", "task_owners_id"))) {
        await safeRun("ALTER TABLE tasks ADD COLUMN task_owners_id INT(11) DEFAULT NULL AFTER user_id", "Add task_owners_id to tasks");
      }
    },
  },
  {
    name: "005_create_assignment_history",
    run: async () => {
      await safeRun(`
        CREATE TABLE IF NOT EXISTS assignment_history (
          id INT(11) NOT NULL AUTO_INCREMENT,
          entity_type ENUM('task_owner','project_owner') NOT NULL,
          entity_id INT(11) NOT NULL,
          project_id INT(11) NOT NULL,
          old_employee_id INT(11) DEFAULT NULL,
          new_employee_id INT(11) NOT NULL,
          changed_by INT(11) NOT NULL,
          reason VARCHAR(255) DEFAULT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY idx_entity (entity_type, entity_id),
          KEY idx_project (project_id),
          KEY idx_new_employee (new_employee_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
      `, "Create assignment_history");
    },
  },
  {
    name: "006_add_re_proforma_number",
    run: async () => {
      if (await hasTable("re_synced_projects") && !(await hasColumn("re_synced_projects", "re_proforma_number"))) {
        await safeRun("ALTER TABLE re_synced_projects ADD COLUMN re_proforma_number VARCHAR(100) DEFAULT NULL AFTER re_proforma_id", "Add re_proforma_number");
      }
    },
  },
  {
    name: "007_create_departments_table",
    run: async () => {
      await safeRun(`
        CREATE TABLE IF NOT EXISTS departments (
          id INT AUTO_INCREMENT PRIMARY KEY,
          name VARCHAR(100) NOT NULL UNIQUE,
          tl_employee_id INT NULL,
          strict_deadline_tracking TINYINT(1) NOT NULL DEFAULT 1,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `, "Create departments");
    },
  },
  {
    name: "008_add_entry_status_to_tasks",
    run: async () => {
      if (await hasTable("tasks") && !(await hasColumn("tasks", "entry_status"))) {
        await safeRun("ALTER TABLE tasks ADD COLUMN entry_status VARCHAR(50) DEFAULT NULL AFTER task_owners_id", "Add entry_status to tasks");
      }
    },
  },
  {
    name: "009_project_updated_service_items",
    run: async () => {
      if (await hasTable("task_owners")) {
        if (!(await hasColumn("task_owners", "re_item_id"))) {
          await safeRun("ALTER TABLE task_owners ADD COLUMN re_item_id VARCHAR(100) DEFAULT NULL", "Add re_item_id to task_owners");
        }
        if (!(await hasColumn("task_owners", "is_hidden"))) {
          await safeRun("ALTER TABLE task_owners ADD COLUMN is_hidden TINYINT(1) DEFAULT 0", "Add is_hidden to task_owners");
        }
        if (!(await hasColumn("task_owners", "hidden_at"))) {
          await safeRun("ALTER TABLE task_owners ADD COLUMN hidden_at TIMESTAMP NULL DEFAULT NULL", "Add hidden_at to task_owners");
        }
        if (!(await hasIndex("task_owners", "uq_task_owners_project_re_item"))) {
          await safeRun("ALTER TABLE task_owners ADD UNIQUE KEY uq_task_owners_project_re_item (project_id, re_item_id)", "Add uq_task_owners_project_re_item");
        }
      }
    },
  },
  {
    name: "010_re_project_departments_and_gm",
    run: async () => {
      await safeRun(`
        CREATE TABLE IF NOT EXISTS re_project_departments (
          id INT AUTO_INCREMENT PRIMARY KEY,
          project_id INT NOT NULL,
          department_id INT NOT NULL,
          assigned_by INT NULL,
          created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_proj_dept (project_id, department_id),
          KEY idx_rpd_project (project_id),
          KEY idx_rpd_dept (department_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `, "Create re_project_departments");

      if (await hasTable("task_owners") && !(await hasColumn("task_owners", "assigned_by_gm"))) {
        await safeRun("ALTER TABLE task_owners ADD COLUMN assigned_by_gm TINYINT(1) DEFAULT 0", "Add assigned_by_gm to task_owners");
      }
      if (await hasTable("project_owners") && !(await hasColumn("project_owners", "assigned_by_gm"))) {
        await safeRun("ALTER TABLE project_owners ADD COLUMN assigned_by_gm TINYINT(1) DEFAULT 0", "Add assigned_by_gm to project_owners");
      }
    },
  },
  {
    name: "011_project_owners_department_scoping",
    run: async () => {
      if (await hasTable("project_owners")) {
        if (!(await hasColumn("project_owners", "department_id"))) {
          await safeRun("ALTER TABLE project_owners ADD COLUMN department_id INT NULL AFTER employee_id", "Add department_id to project_owners");
        }
      }
    },
  },
  {
    name: "012_task_status_enum_expanded",
    run: async () => {
      if (await hasTable("task_owners")) {
        await safeRun(`
          ALTER TABLE task_owners MODIFY COLUMN status ENUM(
            'pending',
            'in_progress',
            'review',
            'waiting_for_approval',
            'scheduled_for_posting',
            'completed'
          ) DEFAULT 'pending';
        `, "Expand task_owners.status ENUM");
      }
    },
  },
  {
    name: "013_task_escalation_logs",
    run: async () => {
      await safeRun(`
        CREATE TABLE IF NOT EXISTS task_escalation_logs (
          id INT AUTO_INCREMENT PRIMARY KEY,
          task_owners_id INT NOT NULL,
          escalation_type VARCHAR(50) NOT NULL DEFAULT 'd4_deadline',
          task_deadline DATE NOT NULL,
          notified_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          status VARCHAR(20) DEFAULT 'sent',
          UNIQUE KEY uq_task_escalation (task_owners_id, escalation_type, task_deadline)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `, "Create task_escalation_logs");
    },
  },
  {
    name: "014_sunday_login_tables",
    run: async () => {
      await safeRun(`
        CREATE TABLE IF NOT EXISTS sunday_login_requests (
          id INT AUTO_INCREMENT PRIMARY KEY,
          employee_id INT NOT NULL,
          employee_name VARCHAR(255) NOT NULL,
          requested_date DATE NOT NULL,
          reason TEXT NOT NULL,
          status ENUM('pending', 'approved', 'rejected', 'expired') DEFAULT 'pending',
          reviewed_by INT DEFAULT NULL,
          reviewed_at DATETIME DEFAULT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_emp_date (employee_id, requested_date),
          INDEX idx_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `, "Create sunday_login_requests");

      await safeRun(`
        CREATE TABLE IF NOT EXISTS sunday_pre_approvals (
          id INT AUTO_INCREMENT PRIMARY KEY,
          employee_id INT NOT NULL,
          employee_name VARCHAR(255) NOT NULL,
          approved_date DATE NOT NULL,
          note TEXT DEFAULT NULL,
          created_by INT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_pre_emp_date (employee_id, approved_date)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
      `, "Create sunday_pre_approvals");
    },
  },
  {
    name: "015_employee_commitments_role",
    run: async () => {
      if (await hasTable("employee_commitments") && !(await hasColumn("employee_commitments", "role"))) {
        await safeRun("ALTER TABLE employee_commitments ADD COLUMN role VARCHAR(100) DEFAULT 'Collaborator'", "Add role to employee_commitments");
      }
    },
  },
  {
    name: "016_tasks_baseline_table",
    run: async () => {
      await safeRun(`
        CREATE TABLE IF NOT EXISTS tasks (
          id INT(11) NOT NULL AUTO_INCREMENT,
          user_id INT(11) NOT NULL,
          task_owners_id INT(11) DEFAULT NULL,
          entry_status VARCHAR(50) DEFAULT NULL,
          name VARCHAR(255) NOT NULL,
          ProjectOrClientName VARCHAR(255) NOT NULL,
          Category VARCHAR(255) NOT NULL,
          SubCategory VARCHAR(255) NOT NULL,
          TaskDescription TEXT NOT NULL,
          task_image VARCHAR(255) DEFAULT NULL,
          postCount VARCHAR(15) NOT NULL DEFAULT '0',
          videoCount VARCHAR(10) NOT NULL DEFAULT '0',
          ConsumingTimeInMin INT(11) NOT NULL DEFAULT 0,
          TotalConsumingTime INT(11) NOT NULL DEFAULT 0,
          task_date VARCHAR(15) DEFAULT NULL,
          post_creative_status VARCHAR(50) DEFAULT NULL,
          video_status VARCHAR(50) DEFAULT NULL,
          other_graphics_name VARCHAR(255) DEFAULT NULL,
          other_graphics_count INT(11) DEFAULT NULL,
          other_graphics_status VARCHAR(50) DEFAULT NULL,
          shootCount INT(11) DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          KEY fk_tasks_user (user_id),
          KEY fk_tasks_task_owners (task_owners_id),
          KEY idx_tasks_date (task_date)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `, "Ensure tasks table exists");
    },
  },
];

async function initAutoMigrations() {
  try {
    // 1. Ensure schema_migrations table exists
    await safeRun(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        migration_name VARCHAR(255) NOT NULL UNIQUE,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
    `, "Ensure schema_migrations table");

    // 2. Fetch applied migrations
    const appliedRows = await query("SELECT migration_name FROM schema_migrations");
    const appliedSet = new Set(appliedRows.map((r) => r.migration_name));

    let newlyApplied = 0;

    for (const mig of migrations) {
      if (!appliedSet.has(mig.name)) {
        try {
          await mig.run();
          await query("INSERT INTO schema_migrations (migration_name) VALUES (?)", [mig.name]);
          newlyApplied++;
          console.log(`[AutoMigrate] ✅ Applied migration: ${mig.name}`);
        } catch (err) {
          console.error(`[AutoMigrate] ❌ Migration ${mig.name} failed:`, err.message);
        }
      }
    }

    if (newlyApplied > 0) {
      console.log(`[AutoMigrate] 🎉 ${newlyApplied} migration(s) applied successfully.`);
    } else {
      console.log(`[AutoMigrate] ⚡ Database schema is up to date (${migrations.length} verified).`);
    }
  } catch (err) {
    console.error("[AutoMigrate] Initialization error:", err.message);
  }
}

module.exports = {
  initAutoMigrations,
  migrations,
};
