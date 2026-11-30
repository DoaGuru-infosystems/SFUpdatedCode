const mysql = require("mysql");
const path = require("path");
const dotenv = require("dotenv");
dotenv.config({ path: path.join(__dirname, "../.env") });

const db = mysql.createPool({
  host: process.env.DB_HOST || "localhost",
  user: process.env.DB_USER || "root",
  password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : "",
  database: process.env.DB_NAME || "dilkeris_sf",
  port: parseInt(process.env.DB_PORT) || 3306,
  connectionLimit: 10,
  waitForConnections: true,
  queueLimit: 0,
  dateStrings: true
});

// Connect to the databases
db.getConnection((err, connection) => {
  if (err) {
    console.error("Error connecting to db1 (Pool):", err);
  } else {
    console.log(
      "Connected to db1 (Pool)! DB Name:",
      connection.config?.database ||
        (db.config &&
          db.config.connectionConfig &&
          db.config.connectionConfig.database),
    );
    connection.release();
  }
});

module.exports = { db };
