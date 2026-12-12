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
let busy = false; // true from submit until the reply (or error) is fully finished

// Whichever element actually overflows is the one that scrolls
const getScroller = () =>
  chatsContainer.scrollHeight > chatsContainer.clientHeight + 1 ? chatsContainer : container;

const chatHistory = [];
const userData = { message: "", file: {} };

/* =========================
   SCROLL TO BOTTOM BUTTON
========================= */
const scrollBtn = document.createElement("button");
scrollBtn.id = "scroll-to-bottom-btn";
scrollBtn.type = "button";
scrollBtn.className = "material-symbols-rounded";
scrollBtn.textContent = "arrow_downward";

if (promptActions) promptActions.appendChild(scrollBtn);

Object.assign(scrollBtn.style, {
  position: "absolute",
  bottom: "calc(100% + 10px)",
  right: "20px",
  width: "45px",
  height: "45px",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "1.4rem",
  borderRadius: "50%",
  cursor: "pointer",
  opacity: "0",
  pointerEvents: "none",
  transition: "opacity .3s ease, transform .3s ease",
  backgroundColor: "var(--secondary-color)",
  color: "var(--text-color)",
  boxShadow: "0 2px 10px rgba(0,0,0,.2)"
});

const toggleScrollBtn = show => {
  scrollBtn.style.opacity = show ? "1" : "0";
  scrollBtn.style.pointerEvents = show ? "auto" : "none";
  scrollBtn.style.transform = show ? "translateY(0)" : "translateY(5px)";
};

scrollBtn.onclick = () => {
  const s = getScroller();
  s.scrollTo({ top: s.scrollHeight, behavior: "smooth" });
};

/* =========================
   HELPERS
========================= */
const scrollToBottom = () => {
  if (!chatsContainer) return;
  const s = getScroller();
  s.scrollTo({
    top: s.scrollHeight,
    behavior: "smooth"  // change to "auto" for instant scroll
  });
};

const createMessage = (html, ...cls) => {
  const div = document.createElement("div");
  div.classList.add("message", ...cls);
  div.innerHTML = html;
  return div;
};

const cleanLLMResponse = txt =>
  txt
    .replace(/^(AI|Bot):\s*/i, "")                     // remove bot prefix
    .replace(/As an AI language model.*?(\n|\. )/i, "") // remove boilerplate
    .split("\n")                                       // split lines
    .map(line => line.trim())                          // remove leading/trailing spaces per line
    .filter(line => line.length > 0)                   // remove empty lines
    .join("\n");                                       // join lines back

// Markdown HTML -> tight block layout (no stray <br> gaps)
const compactHTML = html =>
  html
    .replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_, n, t) =>
      `<div class="md-h"><strong class="subheader-${n <= 3 ? n : "small"}">${t}</strong></div>`)
    .replace(/<li>([\s\S]*?)<\/li>/g, '<div class="md-li">• $1</div>')
    .replace(/<p>([\s\S]*?)<\/p>/g, "<div>$1</div>")
    .replace(/<\/?(ul|ol)>/g, "")
    .replace(/\n/g, "")
    .replace(/(<br>\s*)+<\/div>/g, "</div>");

// Put a blank line after a list when normal text follows, so the text
// is not swallowed into the last bullet (backend strips blank lines)
const prepareMarkdown = txt => {
  const isItem = l => /^\s*([-*•]|\d+[.)])\s+/.test(l);
  const lines = txt.split("\n");
  const out = [];
  lines.forEach((line, idx) => {
    if (idx > 0 && isItem(lines[idx - 1]) && !isItem(line) && line.trim()) out.push("");
    out.push(line);
  });
  return out.join("\n");
};

// Characters revealed per animation tick (higher = faster on long answers)
const CHARS_PER_TICK = 4;

const typingEffect = (text, el, wrapper) => new Promise(resolve => {
  text = prepareMarkdown(text);
  let i = 0;
  let buffer = "";
  const md = window.markdownit({ breaks: true, linkify: true });

  const typeChar = () => {
    if (i < text.length && !stopTyping) {
      buffer += text.slice(i, i + CHARS_PER_TICK);
      i += CHARS_PER_TICK;

      // render full markdown, then tighten spacing
      el.innerHTML = compactHTML(md.render(buffer));

      scrollToBottom();
      setTimeout(typeChar, 1);
    } else {
      wrapper.classList.remove("loading");
      document.body.classList.remove("bot-responding");

      // ADD END-OF-RESPONSE LINE
      const endLine = document.createElement("div");
      endLine.className = "end-of-response";
      endLine.textContent = "—— End of response ——. Ask me anything else!";
      el.appendChild(endLine);

      scrollToBottom();
      resolve();
    }
  };

  typeChar();
});

/* =========================
   CHAT SCROLL HANDLING
========================= */
const onChatScroll = () => {
  const s = getScroller();
  const nearBottom = s.scrollHeight - s.scrollTop <= s.clientHeight + 40;

  scrollLocked = nearBottom;
  toggleScrollBtn(!nearBottom && s.scrollHeight > s.clientHeight);
};
chatsContainer.addEventListener("scroll", onChatScroll);
container.addEventListener("scroll", onChatScroll);

/* =========================
   BACKEND CALL
========================= */
async function generateResponse(botDiv) {
  const textEl = botDiv.querySelector(".message-text");

  if (controller) controller.abort();
  controller = new AbortController();
  const ctrl = controller;

  // Render free instances can take a while to wake up; never hang forever
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, 90000);

  try {
    let response;

    if (userData.file.data) {
      const formData = new FormData();
      formData.append("query", userData.message);

      const bytes = Uint8Array.from(atob(userData.file.data), c => c.charCodeAt(0));
      formData.append(
        "file",
        new Blob([bytes], { type: userData.file.mime_type }),
        userData.file.fileName
      );

      response = await fetch(API_URL, {
        method: "POST",
        body: formData,
        signal: controller.signal
      });
    } else {
      response = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: userData.message }),
        signal: controller.signal
      });
    }

    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Backend error");

    const cleanText = cleanLLMResponse(data.response);
    await typingEffect(cleanText, textEl, botDiv);
  } catch (err) {
    console.error("[Chickle] Request failed:", err);
    textEl.textContent = timedOut
      ? "⏳ The server is waking up. Please try again in a moment."
      : err.name === "AbortError"
        ? "❌ Response stopped."
        : "❌ Failed to generate response.";
    textEl.style.color = "#d62939";
    botDiv.classList.remove("loading");
    // unlock the UI, otherwise every later click/submit is silently ignored
    document.body.classList.remove("bot-responding");
  } finally {
    clearTimeout(timer);
    userData.file = {};
  }
}

/* =========================
   FORM SUBMIT
========================= */
promptForm.addEventListener("submit", async e => {
  e.preventDefault();
  stopTyping = false;

  if (!hasShrunk) {
    navbar.classList.add("shrink");
    hasShrunk = true;
  }

  const msg = promptInput.value.trim();
  if (!msg || busy) return;
  busy = true;

  userData.message = msg;
  promptInput.value = "";
  document.body.classList.add("bot-responding", "chats-active");

  const userHTML = `<p class="message-text"></p>`;
  const userDiv = createMessage(userHTML, "user-message");
  userDiv.querySelector(".message-text").textContent = msg;
  chatsContainer.appendChild(userDiv);
  scrollToBottom();

  setTimeout(async () => {
    try {
      const botDiv = createMessage(
        `<img class="avatar" src="img/Main image ai.png" />
         <p class="message-text md-root">Just a sec...</p>`,
        "bot-message",
        "loading"
      );
      chatsContainer.appendChild(botDiv);
      scrollToBottom();
      await generateResponse(botDiv);
    } catch (err) {
      console.error("[Chickle] Unexpected error:", err);
    } finally {
      // guaranteed unlock: later clicks and submits always work
      busy = false;
      document.body.classList.remove("bot-responding");
    }
  }, 60);
});

/* =========================
   STOP RESPONSE
========================= */
document.querySelector("#stop-response-btn").onclick = () => {
  // Abort backend request
  if (controller) {
    controller.abort();
    controller = null;
  }

  // Stop typing animation
  stopTyping = true;

  // Restore UI state
  document.body.classList.remove("bot-responding");

  // Remove loading state safely
  const loadingBot = chatsContainer.querySelector(".bot-message.loading");
  if (loadingBot) {
    loadingBot.classList.remove("loading");

    const textEl = loadingBot.querySelector(".message-text");
    if (textEl) {
      textEl.textContent = "❌ Response stopped.";
      textEl.style.color = "#d62939";
    }
  }

  // Restore scroll behavior
  scrollLocked = false;

  // Show scroll-to-bottom button if needed
  if (getScroller().scrollHeight > getScroller().clientHeight) {
    toggleScrollBtn(true);
  }
};

/* =========================
   THEME
========================= */
const isLight = localStorage.getItem("themeColor") === "light_mode";
document.body.classList.toggle("light-theme", isLight);
themeToggleBtn.textContent = isLight ? "dark_mode" : "light_mode";

themeToggleBtn.onclick = () => {
  const light = document.body.classList.toggle("light-theme");
  localStorage.setItem("themeColor", light ? "light_mode" : "dark_mode");
  themeToggleBtn.textContent = light ? "dark_mode" : "light_mode";
};

/* =========================
   SUGGESTION BOXES
========================= */
document.querySelectorAll(".suggestions-item").forEach(suggestion => {
  suggestion.addEventListener("click", () => {
    // HARD RESET file UI state
    userData.file = {};
    fileUploadWrapper.classList.remove(
      "active",
      "img-attached",
      "file-attached"
    );

    promptInput.value = suggestion.querySelector(".text").textContent;
    console.log("[Chickle] suggestion clicked");
    promptForm.dispatchEvent(new Event("submit", { cancelable: true }));
  });
});

/* =========================
   FILE UPLOAD TRIGGERS
========================= */
document.querySelector("#add-file-btn").onclick = () => fileInput.click();
document.querySelector(".file-icon").onclick = () => fileInput.click();

/* =========================
   FILE HANDLING (PDF ONLY)
========================= */
fileInput.addEventListener("change", () => {
  const file = fileInput.files[0];
  if (!file) return;

  // HARD BLOCK NON-PDF FILES
  const isPdf =
    file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");

  if (!isPdf) {
    fileInput.value = "";
    userData.file = {};
    alert("Upload PDF only");
    return;
  }

  const reader = new FileReader();

  reader.onload = e => {
    const base64String = e.target.result.split(",")[1];

    // PDF has no image preview, so clear it
    const preview = fileUploadWrapper.querySelector(".file-preview");
    if (preview) preview.src = "";

    fileUploadWrapper.classList.add("active", "file-attached");
    fileUploadWrapper.classList.remove("img-attached");

    userData.file = {
      fileName: file.name,
      data: base64String,
      mime_type: "application/pdf",
      isImage: false
    };

    // allow re-upload of same file
    fileInput.value = "";
  };

  reader.readAsDataURL(file);
});

/* CANCEL FILE — FULL RESET */
document.querySelector("#cancel-file-btn").onclick = () => {
  userData.file = {};
  fileUploadWrapper.classList.remove(
    "active",
    "img-attached",
    "file-attached"
  );
};

/* =========================
   DELETE CHATS
========================= */
document.querySelector("#delete-chats-btn").addEventListener("click", () => {
  // Clear messages
  chatsContainer.innerHTML = "";
  chatHistory.length = 0;

  // Reset UI state
  document.body.classList.remove("chats-active", "bot-responding");
  navbar.classList.remove("shrink");
  hasShrunk = false;
  stopTyping = false;
  scrollLocked = true;
  busy = false;

  // Hide scroll button
  toggleScrollBtn(false);

  // Reset file state
  userData.file = {};
  fileUploadWrapper.className = "file-upload-wrapper";

  // RESTORE SUGGESTIONS
  document.querySelector(".suggestions")?.classList.remove("hide");

  // REPLAY CHICKLE CORPS ANIMATION
  wrapper.classList.add("animate-slide");
  setTimeout(() => wrapper.classList.remove("animate-slide"), 600);
});

/* =========================
   INIT
========================= */
window.addEventListener("DOMContentLoaded", () => {
  wrapper.classList.add("animate-slide");
  document.body.classList.add("fade-in-bottom");
  setTimeout(() => wrapper.classList.remove("animate-slide"), 600);
});
