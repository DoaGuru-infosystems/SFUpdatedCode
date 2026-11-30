const { join, dirname } = require("path");
const dotenv = require("dotenv");
dotenv.config({ path: join(__dirname, ".env") });
const express = require("express");
const bodyParser = require("body-parser");
const nodemailer = require("nodemailer");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const path = require("path");
const fs = require("fs");
const http = require("http");
const socketUtil = require("./utils/socket");
const morgan = require("morgan")



const app = express();
app.set("trust proxy", true);
const server = http.createServer(app);
const io = socketUtil.init(server);

io.on("connection", (socket) => {
  console.log("⚡ Admin/Client connected to Socket.io:", socket.id);

  socket.on("join_admin_room", () => {
    socket.join("admin_room");
    console.log(`🛡️ Socket ${socket.id} joined admin_room`);
  });

  socket.on("join_employee_room", (empId) => {
    socket.join(`employee_${empId}`);
  });

  socket.on("disconnect", () => {
    console.log("❌ Socket disconnected:", socket.id);
  });
});

const schedule = require("node-schedule");
const userRoutes = require("./router/userRoute.js");
const authRoutes = require("./router/authRoute.js");
const deleteRoute = require("./router/deletsRoutes.js");
const updateRoute = require("./router/updatesRoute.js");
const emailRoutes = require("./router/emailRoutes.js");
const attendanceRotue = require("./router/attendanceRoute.js");
const salaryRoute = require("./router/salaryRoute.js");
const commitmentRoute = require("./router/commitmentRoute.js");
const leaderRoute = require("./router/leaderRoute.js");
const reWebhookRoute = require("./router/reWebhookRoute.js");
const projectAssignmentRoute = require("./router/projectAssignmentRoute.js");
const departmentRoute = require("./router/departmentRoute.js");

const getOfferLetters = require("./router/letterRoutes.js");
const saveInternshipOffer = require("./router/letterRoutes.js");
const getOfferLetterById = require("./router/letterRoutes.js");
const updateOfferLetter = require("./router/letterRoutes.js");
const updateInternshipOffer = require("./router/letterRoutes.js");
require("./utils/fetchGoogleHolidays");
// const reminderRoute = require("./router/reminderRoute.js");
const sundayLoginRoute = require("./router/sundayLoginRoute.js");

// ── Scheduler Plugin ──────────────────────────────────────────
const schedulerRoute = require("./router/schedulerRoute.js");
const { startSchedulerCron } = require("./services/scheduler/cronService.js");
const { exec } = require("child_process");
// const cron = require('node-cron');
const { getAllAssociates } = require("./controller/sheduler/email.js");
const {
  scheduleWeeklyReport,
} = require("./controller/sheduler/weeklyTaskReport");
const {
  scheduleLoginReminder,
  scheduleLogoutReminder,
  scheduleAdminAbsentEmployeeReminder,
  scheduleCheckNoTaskEmployee,
} = require("./controller/notificationController");
const {
  sendWhatsApp,
  logoutReminderWhatsApp,
  scheduleLogoutReminderWhatsapp,
  scheduleLoginReminderWhatsapp,
  scheduleAdminAbsentCheckReminderWhatsapp,
  adminAbsentCheckReminderWhatsApp,
} = require("./utils/whatsappUtils");
const { fetchAndInsertHolidays } = require("./utils/fetchGoogleHolidays");

app.use(bodyParser.json());

// ── CORS ──────────────────────────────────────────────────────────────────────
// Allow any origin during local/ngrok development; in production the reverse
// proxy (nginx / sf.doaguru.com) handles CORS so this stays permissive.
const corsOptions = {
  origin: function (origin, callback) {
    // Allow requests with no origin (mobile apps, curl, Postman, server-side)
    // and any browser origin.
    callback(null, true);
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "ngrok-skip-browser-warning",
    "X-Requested-With",
  ],
};
app.use(cors(corsOptions));
// Handle pre-flight OPTIONS for all routes
app.options("*", cors(corsOptions));
// ─────────────────────────────────────────────────────────────────────────────

app.use(morgan('combined'))
app.use(express.json());
app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));
app.use(userRoutes);
app.use(authRoutes);
app.use(deleteRoute);
app.use(updateRoute);
app.use("/api/email", emailRoutes);
app.use("/api", attendanceRotue);
app.use("/api", salaryRoute);
app.use(commitmentRoute);
app.use(leaderRoute);
app.use(reWebhookRoute);
app.use(projectAssignmentRoute);
app.use(departmentRoute);
app.use(sundayLoginRoute);
// app.use("/api", reminderRoute);

// Scheduler Plugin Routes
global.schedulerUseMockDb = false;
app.use("/api/scheduler", schedulerRoute);

app.use("/api/get-letters", getOfferLetters);
app.use("/api/save-intern-offer", saveInternshipOffer);
app.use("/api/get-letter-by-id", getOfferLetterById);
app.use("/api/update-offer-letter", updateOfferLetter);
app.use("/api/update-intern-offer", updateInternshipOffer);

// Letters Plugin Routes
const letterRoutes = require("./router/letterRoutes.js");
const { getWarningLetters, downloadWarningPdf } = require("./controller/letters/WarPdfController.js");
app.use("/api/letter-routes", letterRoutes);
app.use("/letterRoutes", letterRoutes);
app.get("/api/getWarningLetters", getWarningLetters);
app.get("/api/downloadPdf/:id", downloadWarningPdf);

// Serve uploaded files (images) for front-end
app.use("/uploads", express.static("uploads"));
app.use(
  "/selfiePicture",
  express.static(path.join(__dirname, "selfiePicture")),
);

// // Configure Nodemailer SMTP
const transporter = nodemailer.createTransport({
  host: "doaguru.com",
  port: 465,
  secure: true, // true for port 465
  auth: {
    user: "hr@doaguru.com",
    pass: "hrAbhinav@Doaguru#",
  },
});

// ── Serve React Frontend (Safely checks if build exists) ──────
const buildPath = join(__dirname, "build");
const indexPath = join(buildPath, "index.html");

if (fs.existsSync(indexPath)) {
  app.use(express.static(buildPath));
  app.get("*", (req, res, next) => {
    // If the request is for an API route, skip serving the React HTML file
    if (req.url.startsWith("/api") || req.url.startsWith("/letterRoutes")) {
      return next();
    }
    res.sendFile(indexPath);
  });
} else {
  app.get("/", (req, res) => {
    res.json({
      status: "success",
      message: "Sales Funnel Backend API is running successfully!",
    });
  });
}

app.post("/api/test-whatsapp", async (req, res) => {
  const { users } = req.body; // Array of { number, name }

  if (!Array.isArray(users)) {
    return res
      .status(400)
      .json({ success: false, message: "Users must be an array" });
  }

  try {
    const results = await Promise.all(
      users.map(({ number, name }) => sendWhatsApp(number, name)),
    );
    res.json({ success: true, results });
  } catch (error) {
    res.status(500).json({ success: false, error });
  }
});

app.post("/api/test-whatsapp-two", async (req, res) => {
  try {
    const result = await sendAdminAbsentCheckReminderWhatsApp(
      toNumber,
      count,
      today,
    );
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, message: error });
  }
});

// app.post("/api/holiday-fetch", fetchAndInsertHolidays);

setInterval(() => {
  getAllAssociates();
}, 1000 * 60);

// for test purpose

// // Send Email Function
// const sendTestEmail = async () => {
//   try {
//     const info = await transporter.sendMail({
//       from: 'hr@doaguru.com',
//       to: 'mkuldeep313@gmail.com', // ← yahan aap apna test email likh lo
//       subject: 'Test Email from Node.js',
//       text: 'Hello Priyanshu Ji, this is a test email sent using cPanel SMTP and Node.js!',
//     });

//     console.log('Email sent:', info.messageId);
//     return { success: true, message: 'Email sent', messageId: info.messageId };
//   } catch (error) {
//     console.error('ror sending email:', error.message);
//     return { success: false, message: error.message };
//   }
// };

// // GET API to trigger test mail
// app.get('/api/send-test-mail', async (req, res) => {
//   const result = await sendTestEmail();
//   res.json(result);
// });

// // Scheduled Email (runs once after 1 min for demo)
// schedule.scheduleJob('*/1 * * * *', () => {
//   console.log(' Scheduled job triggered');
//   sendTestEmail();
// });

// schedule.scheduleJob('0 18 * * 6', () => { // Every Saturday at 18:00
//     console.log(' Weekly scheduled report job');
//     scheduleWeeklyReport();
//   });

// app.get("/api/test-login-reminder", (req, res) => {
//   try {
//     handleLoginReminder();
//     res.send("✅ Login reminder triggered.");
//   } catch (error) {
//     res.status(500).send("❌ Error triggering login reminder.");
//   }
// });

// // Test Logout Reminder
// app.get("/api/test-logout-reminder", (req, res) => {
//   try {
//     handleLogoutReminder();
//     res.send("✅ Logout reminder triggered.");
//   } catch (error) {
//     res.status(500).send("❌ Error triggering logout reminder.");
//   }
// });

// schedule.scheduleJob("* * * * *", () => {
//   console.log("⏰ Scheduled login reminder running...");
//   runLoginReminder();
// });

scheduleWeeklyReport();
scheduleLoginReminder();
scheduleLogoutReminder();
scheduleAdminAbsentEmployeeReminder();

// whatsapp-reminder
scheduleLogoutReminderWhatsapp();
scheduleLoginReminderWhatsapp();
scheduleCheckNoTaskEmployee();

// ── Automatic Database Migrations ─────────────────────────────
const { initAutoMigrations } = require("./services/autoMigrationService");
initAutoMigrations().catch((err) => {
  console.warn("[AutoMigrate] Background migration warning:", err.message);
});

// ── Scheduler Plugin Cron ─────────────────────────────────────
try {
  startSchedulerCron();
} catch (e) {
  console.warn("[Scheduler] Cron failed to start:", e.message);
}
// scheduleAdminAbsentCheckReminderWhatsapp();

// require("./cron/attendanceReminder");

const PORT = process.env.PORT || 8080;

server.listen(PORT, () => {
  console.log("🚀 Server & Socket.io running on port", PORT);
});
// Nodemon trigger change

// Triggering nodemon restart
