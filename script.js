/* =========================
   CONFIG
========================= */
const API_URL = "https://chickle-backend-contract-analysis.onrender.com/ask";

/* =========================
   DOM REFERENCES
========================= */
const container = document.querySelector(".container");
const chatsContainer = document.querySelector(".chats-container");
const promptForm = document.querySelector(".prompt-form");
const promptInput = promptForm.querySelector(".prompt-input");
const fileInput = promptForm.querySelector("#file-input");
const fileUploadWrapper = promptForm.querySelector(".file-upload-wrapper");
const themeToggleBtn = document.querySelector("#theme-toggle-btn");
const navbar = document.querySelector(".navbar");
const promptActions = document.querySelector(".prompt-actions");
const wrapper = document.getElementById("main-wrapper");

/* =========================
   STATE
========================= */
let controller = null;
let stopTyping = false;
let hasShrunk = false;
let scrollLocked = true;

const chatHistory = [];
const userData = { message: "", file: {} };

/* =========================
   SCROLL TO BOTTOM BUTTON
========================= */
const scrollBtn = document.createElement("button");
scrollBtn.id = "scroll-to-bottom-btn";
scrollBtn.type = "button";
