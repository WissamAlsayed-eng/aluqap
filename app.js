import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore,
  collection,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// تهيئة Firebase لمشروع AL-AQAB SC
const firebaseConfig = {
  apiKey: "AIzaSyARJy2NlkSQSYYP_GGl0qHEbQi7WjcPWZs",
  authDomain: "al-aqab-sc.firebaseapp.com",
  projectId: "al-aqab-sc",
  storageBucket: "al-aqab-sc.firebasestorage.app",
  messagingSenderId: "58864794906",
  appId: "1:58864794906:web:bd28bd27f5352befb380a3",
  measurementId: "G-YG76ER77F1"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// حالة المنصة
const ADMIN_CODE = "2026";
let isAdminMode = false;
let playersData = [];
let lineupItems = [];
let lineupTokenScale = 0.95;
let savedLineupsDocs = [];
let bookingsDocs = [];
let matchesDocs = [];
let newsDocs = [];
let editingPlayerId = null;
let pendingPhotoDataUrl = "";

// مراجع العناصر
const cloudStatusEl = document.getElementById("cloud-status");
const adminBtn = document.getElementById("admin-btn");
const navLinks = document.querySelectorAll(".nav-link");
const tabPanels = document.querySelectorAll(".tab-panel");
const firestoreReadErrors = new Set();

function markFirestoreReadOk(scope) {
  firestoreReadErrors.delete(scope);
  if (!firestoreReadErrors.size && cloudStatusEl) {
    cloudStatusEl.textContent = "متصل سحابياً • al-aqab-sc";
    cloudStatusEl.classList.remove("is-error");
  }
}

function markFirestoreReadError(scope, err) {
  console.error(`تعذر قراءة ${scope} من Firestore:`, err);
  firestoreReadErrors.add(scope);
  if (cloudStatusEl) {
    cloudStatusEl.textContent = `تعذر تحميل ${scope} • تحقق من الاتصال والصلاحيات`;
    cloudStatusEl.classList.add("is-error");
  }
}

// التنقل بين الأقسام
function switchTab(tabId) {
  navLinks.forEach((b) => b.classList.toggle("active", b.getAttribute("data-tab") === tabId));
  tabPanels.forEach((p) => p.classList.toggle("active", p.id === tabId));
}

navLinks.forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.getAttribute("data-tab")));
});

document.querySelectorAll("[data-jump-tab]").forEach((el) => {
  el.addEventListener("click", () => switchTab(el.getAttribute("data-jump-tab")));
});

// وضع المدير
adminBtn.addEventListener("click", () => {
  if (!isAdminMode) {
    const code = prompt("أدخل رمز المدير:");
    if (code === ADMIN_CODE) {
      isAdminMode = true;
      adminBtn.textContent = "خروج المدير (مفعل)";
      alert("تم تفعيل وضع المدير.");
    } else if (code !== null) {
      alert("الرمز غير صحيح.");
    }
  } else {
    isAdminMode = false;
    adminBtn.textContent = "دخول المدير";
    resetPlayerForm();
  }
});

// ضغط الصور محلياً عبر Canvas وحفظها كنص Base64 خفيف في Firestore (مجاني 100%)
function compressImageToDataUrl(file, maxEdge = 360, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxEdge) {
          height = Math.round((height * maxEdge) / width);
          width = maxEdge;
        } else if (height >= width && height > maxEdge) {
          width = Math.round((width * maxEdge) / height);
          height = maxEdge;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function boundedValue(value, min, max, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function statValue(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 40 && n <= 99 ? n : fallback;
}

function ensureSelectOption(selectEl, value, fallbackValue) {
  const clean = String(value || "").trim();
  if (!clean) {
    selectEl.value = fallbackValue;
    return;
  }
  const hasOption = Array.from(selectEl.options).some((opt) => opt.value === clean);
  if (!hasOption) {
    const customOpt = document.createElement("option");
    customOpt.value = clean;
    customOpt.textContent = clean;
    selectEl.appendChild(customOpt);
  }
  selectEl.value = clean;
}

// اللاعبون والبطاقات
const playerForm = document.getElementById("player-form");
const playerNameInput = document.getElementById("player-name");
const playerNumberInput = document.getElementById("player-number");
const playerPositionInput = document.getElementById("player-position");
const playerRatingInput = document.getElementById("player-rating");
const playerPacInput = document.getElementById("player-pac");
const playerShoInput = document.getElementById("player-sho");
const playerPasInput = document.getElementById("player-pas");
const playerDriInput = document.getElementById("player-dri");
const playerDefInput = document.getElementById("player-def");
const playerPhyInput = document.getElementById("player-phy");
const playerAgeInput = document.getElementById("player-age");
const playerHeightInput = document.getElementById("player-height");
const playerWeightInput = document.getElementById("player-weight");
const playerFootInput = document.getElementById("player-foot");
const playerPhotoFileInput = document.getElementById("player-photo-file");
const photoPreviewWrap = document.getElementById("photo-preview-wrap");
const photoPreviewImg = document.getElementById("photo-preview-img");
const removePhotoBtn = document.getElementById("remove-photo-btn");
const cancelPlayerEditBtn = document.getElementById("cancel-player-edit-btn");
const savePlayerBtn = document.getElementById("save-player-btn");
const playersCardsGrid = document.getElementById("players-cards-grid");

playerPhotoFileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    pendingPhotoDataUrl = await compressImageToDataUrl(file);
    photoPreviewImg.src = pendingPhotoDataUrl;
    photoPreviewWrap.style.display = "flex";
  } catch (err) {
    console.error("خطأ في ضغط الصورة:", err);
    alert("تعذر قراءة الصورة، جرّب صورة أخرى.");
  }
});

removePhotoBtn.addEventListener("click", () => {
  pendingPhotoDataUrl = "";
  playerPhotoFileInput.value = "";
  photoPreviewImg.removeAttribute("src");
  photoPreviewWrap.style.display = "none";
});

function resetPlayerForm() {
  editingPlayerId = null;
  playerForm.reset();
  playerPositionInput.value = "ST";
  playerFootInput.value = "يمين";
  playerRatingInput.value = "82";
  playerPacInput.value = "82";
  playerShoInput.value = "80";
  playerPasInput.value = "80";
  playerDriInput.value = "82";
  playerDefInput.value = "72";
  playerPhyInput.value = "78";
  playerAgeInput.value = "25";
  playerHeightInput.value = "180";
  playerWeightInput.value = "75";
  savePlayerBtn.textContent = "حفظ بيانات اللاعب";
  cancelPlayerEditBtn.style.display = "none";
  pendingPhotoDataUrl = "";
  playerPhotoFileInput.value = "";
  photoPreviewImg.removeAttribute("src");
  photoPreviewWrap.style.display = "none";
}

cancelPlayerEditBtn.addEventListener("click", resetPlayerForm);

playerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = playerNameInput.value.trim();
  const number = Number(playerNumberInput.value);
  const position = playerPositionInput.value.trim().toUpperCase();
  const rating = statValue(playerRatingInput.value, 80);
  const foot = playerFootInput.value.trim() || "يمين";

  if (!name || !number || !position) {
    alert("أكمل الاسم والرقم والمركز قبل الحفظ.");
    return;
  }

  const existing = playersData.find((p) => p.id === editingPlayerId);
  const photo = pendingPhotoDataUrl || (existing ? existing.photo || "" : "");

  const payload = {
    name,
    number,
    position,
    rating,
    pac: statValue(playerPacInput.value, rating),
    sho: statValue(playerShoInput.value, rating),
    pas: statValue(playerPasInput.value, rating),
    dri: statValue(playerDriInput.value, rating),
    def: statValue(playerDefInput.value, Math.max(40, rating - 8)),
    phy: statValue(playerPhyInput.value, Math.max(40, rating - 4)),
    age: boundedValue(playerAgeInput.value, 10, 60, 25),
    height: boundedValue(playerHeightInput.value, 100, 230, 180),
    weight: boundedValue(playerWeightInput.value, 35, 150, 75),
    foot,
    photo,
    updatedAt: Date.now()
  };

  try {
    if (editingPlayerId) {
      await updateDoc(doc(db, "players", editingPlayerId), payload);
    } else {
      await addDoc(collection(db, "players"), {
        ...payload,
        createdAt: Date.now()
      });
    }
    resetPlayerForm();
  } catch (err) {
    console.error("خطأ حفظ اللاعب:", err);
    alert("حدث خطأ أثناء حفظ بيانات اللاعب في Firestore. تحقق من الاتصال والصلاحيات.");
  }
});

function renderPlayersCards() {
  playersCardsGrid.innerHTML = "";
  if (!playersData.length) {
    playersCardsGrid.innerHTML = "<p class='showcase-empty'>لا يوجد لاعبون مضافون حالياً. أضف أول لاعب من النموذج بالأعلى.</p>";
    return;
  }

  playersData.forEach((p) => {
    const card = document.createElement("div");
    card.className = "player-card";

    const rating = statValue(p.rating, 80);
    const pac = statValue(p.pac, rating);
    const sho = statValue(p.sho, rating);
    const pas = statValue(p.pas, rating);
    const dri = statValue(p.dri, rating);
    const def = statValue(p.def, Math.max(40, rating - 8));
    const phy = statValue(p.phy, Math.max(40, rating - 4));
    const age = boundedValue(p.age, 10, 60, 25);
    const height = boundedValue(p.height, 100, 230, 180);
    const weight = boundedValue(p.weight, 35, 150, 75);
    const footLabel = p.foot || "يمين";

    const avatarHtml = p.photo
      ? `<img class="player-photo" src="${p.photo}" alt="${p.name || "لاعب"}" />`
      : `<div class="player-photo"><span>#${p.number || "-"}</span></div>`;

    card.innerHTML = `
      <div class="player-card-topline">
        <div class="player-rating"><strong>${rating}</strong><span>OVR</span></div>
        <div class="player-card-position"><strong>${p.position || "ST"}</strong><span>المركز الأساسي</span></div>
      </div>
      <div class="player-card-portrait">
        ${avatarHtml}
        <span class="shirt-number">#${p.number || "-"}</span>
      </div>
      <div class="player-card-name">${p.name || "لاعب العقاب"}</div>
      <div class="player-card-note">القدم: ${footLabel}</div>
      <div class="player-physical-stats" aria-label="البيانات البدنية">
        <div><strong>${age}</strong><span>العمر</span></div>
        <div><strong>${height}<small>سم</small></strong><span>الطول</span></div>
        <div><strong>${weight}<small>كجم</small></strong><span>الوزن</span></div>
      </div>
      <div class="player-card-stats">
        <div><strong>${pac}</strong><span>PAC / رتم</span></div>
        <div><strong>${sho}</strong><span>SHO</span></div>
        <div><strong>${pas}</strong><span>PAS</span></div>
        <div><strong>${dri}</strong><span>DRI</span></div>
        <div><strong>${def}</strong><span>DEF</span></div>
        <div><strong>${phy}</strong><span>PHY</span></div>
      </div>
      <div class="player-card-actions">
        <button type="button" class="btn-outline edit-btn">تعديل</button>
        <button type="button" class="btn-danger-sm del-btn">حذف</button>
      </div>
    `;

    card.querySelector(".edit-btn").addEventListener("click", () => {
      editingPlayerId = p.id;
      playerNameInput.value = p.name || "";
      playerNumberInput.value = p.number || "";
      ensureSelectOption(playerPositionInput, (p.position || "ST").toUpperCase(), "ST");
      ensureSelectOption(playerFootInput, p.foot || "يمين", "يمين");
      playerRatingInput.value = rating;
      playerPacInput.value = pac;
      playerShoInput.value = sho;
      playerPasInput.value = pas;
      playerDriInput.value = dri;
      playerDefInput.value = def;
      playerPhyInput.value = phy;
      playerAgeInput.value = age;
      playerHeightInput.value = height;
      playerWeightInput.value = weight;
      savePlayerBtn.textContent = "تحديث بيانات اللاعب";
      cancelPlayerEditBtn.style.display = "inline-block";

      if (p.photo) {
        pendingPhotoDataUrl = p.photo;
        photoPreviewImg.src = p.photo;
        photoPreviewWrap.style.display = "flex";
      } else {
        pendingPhotoDataUrl = "";
        photoPreviewWrap.style.display = "none";
      }
      playerForm.scrollIntoView({ behavior: "smooth" });
    });

    card.querySelector(".del-btn").addEventListener("click", async () => {
      if (!confirm(`حذف اللاعب "${p.name}"؟`)) return;
      try {
        await deleteDoc(doc(db, "players", p.id));
      } catch (err) {
        console.error("خطأ حذف اللاعب:", err);
        alert("تعذر حذف اللاعب.");
      }
    });

    playersCardsGrid.appendChild(card);
  });
}

// التشكيلة الحرة: سحب من القائمة + إضافة بأي عدد + حفظ في Firestore + قائمة التشكيلات المحفوظة
const lineupSquadList = document.getElementById("lineup-squad-list");
const freePitch = document.getElementById("free-pitch");
const lineupTitleInput = document.getElementById("lineup-title-input");
const saveLineupBtn = document.getElementById("save-lineup-btn");
const clearLineupBtn = document.getElementById("clear-lineup-btn");
const tokenScaleDownBtn = document.getElementById("token-scale-down-btn");
const tokenScaleUpBtn = document.getElementById("token-scale-up-btn");
const tokenScaleLabel = document.getElementById("token-scale-label");
const savedLineupsList = document.getElementById("saved-lineups-list");

function applyLineupTokenScale(nextScale) {
  lineupTokenScale = Math.max(0.65, Math.min(1.35, Number(nextScale.toFixed(2))));
  if (tokenScaleLabel) {
    tokenScaleLabel.textContent = `${Math.round(lineupTokenScale * 100)}%`;
  }
  if (freePitch) {
    freePitch.querySelectorAll(".pitch-token").forEach((el) => {
      el.style.setProperty("--token-scale", String(lineupTokenScale));
    });
  }
}

tokenScaleDownBtn?.addEventListener("click", () => {
  applyLineupTokenScale(lineupTokenScale - 0.1);
});

tokenScaleUpBtn?.addEventListener("click", () => {
  applyLineupTokenScale(lineupTokenScale + 0.1);
});

applyLineupTokenScale(lineupTokenScale);

function renderLineupSquad() {
  if (!lineupSquadList) return;
  lineupSquadList.innerHTML = "";

  if (!playersData.length) {
    lineupSquadList.innerHTML = "<p class='mini-hint'>أضف لاعبين أولاً من تبويب اللاعبون والبطاقات.</p>";
    return;
  }

  playersData.forEach((p) => {
    const item = document.createElement("div");
    item.className = "squad-item";
    item.draggable = true;

    const thumb = p.photo
      ? `<img src="${p.photo}" alt="${p.name || "لاعب"}" />`
      : `<span class="num-badge">#${p.number || "-"}</span>`;

    const basePos = p.position || "ST";
    const rating = statValue(p.rating, 80);

    item.innerHTML = `
      <div class="squad-player-meta">
        ${thumb}
        <div style="min-width:0;">
          <strong>${p.name || "لاعب العقاب"}</strong>
          <span class="squad-player-sub">OVR ${rating} • ${basePos} • #${p.number || "-"}</span>
        </div>
      </div>
      <button type="button" class="btn-outline add-pitch-btn" style="padding:5px 9px; font-size:11.5px; flex-shrink:0;">+ إضافة</button>
    `;

    item.addEventListener("dragstart", (ev) => {
      ev.dataTransfer?.setData("text/plain", String(p.id));
    });

    item.querySelector(".add-pitch-btn").addEventListener("click", () => {
      const offset = ((lineupItems.length % 7) - 3) * 6;
      addTokenToPitch(p, 50 + offset, 50 + offset * 0.6);
    });

    lineupSquadList.appendChild(item);
  });
}

freePitch?.addEventListener("dragover", (e) => {
  e.preventDefault();
});

freePitch?.addEventListener("drop", (e) => {
  e.preventDefault();
  const id = e.dataTransfer?.getData("text/plain");
  if (!id) return;
  const player = playersData.find((p) => String(p.id) === String(id));
  if (!player) return;
  const rect = freePitch.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * 100;
  const y = ((e.clientY - rect.top) / rect.height) * 100;
  addTokenToPitch(player, x, y);
});

function addTokenToPitch(player, xPercent = 50, yPercent = 50) {
  if (!player) return;
  lineupItems.push({
    tokenId: `${player.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    playerId: player.id,
    name: player.name || "لاعب العقاب",
    number: player.number || "",
    rating: statValue(player.rating, 80),
    photo: player.photo || "",
    role: player.position || "ST",
    xPercent: Math.max(8, Math.min(92, xPercent)),
    yPercent: Math.max(8, Math.min(92, yPercent))
  });
  updateKpis();
  renderFreePitch();
}

function renderFreePitch() {
  if (!freePitch) return;
  freePitch.querySelectorAll(".pitch-token").forEach((el) => el.remove());

  lineupItems.forEach((tokenData, idx) => {
    const el = document.createElement("div");
    el.className = "pitch-token";
    el.style.left = `${tokenData.xPercent}%`;
    el.style.top = `${tokenData.yPercent}%`;
    el.style.setProperty("--token-scale", String(lineupTokenScale));

    const avatar = tokenData.photo
      ? `<img src="${tokenData.photo}" alt="${tokenData.name}" />`
      : `<span class="num-badge">#${tokenData.number || idx + 1}</span>`;

    const ratingLabel = statValue(tokenData.rating, 80);

    el.innerHTML = `
      <button type="button" class="pitch-token-remove" title="إزالة من الملعب">×</button>
      <div class="pitch-token-top">
        <span>OVR ${ratingLabel}</span>
        <span>#${tokenData.number || idx + 1}</span>
      </div>
      ${avatar}
      <div class="pitch-token-name">${tokenData.name}</div>
      <input
        type="text"
        class="pitch-role-edit"
        value="${tokenData.role || ""}"
        placeholder="المركز"
        title="عدّل مركز اللاعب هنا مثل CM أو CAM"
        aria-label="تعديل مركز اللاعب داخل التشكيلة"
      />
    `;

    el.querySelector(".pitch-token-remove").addEventListener("click", (e) => {
      e.stopPropagation();
      lineupItems = lineupItems.filter((t) => t.tokenId !== tokenData.tokenId);
      updateKpis();
      renderFreePitch();
    });

    const roleInput = el.querySelector(".pitch-role-edit");
    roleInput.addEventListener("pointerdown", (e) => e.stopPropagation());
    roleInput.addEventListener("mousedown", (e) => e.stopPropagation());
    roleInput.addEventListener("input", (e) => {
      tokenData.role = e.target.value.toUpperCase();
    });

    el.addEventListener("pointerdown", (e) => {
      if (e.target === roleInput || e.target.classList.contains("pitch-token-remove")) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add("is-dragging");

      const onPointerMove = (moveEvt) => {
        const rect = freePitch.getBoundingClientRect();
        const x = ((moveEvt.clientX - rect.left) / rect.width) * 100;
        const y = ((moveEvt.clientY - rect.top) / rect.height) * 100;
        tokenData.xPercent = Math.max(7, Math.min(93, x));
        tokenData.yPercent = Math.max(7, Math.min(93, y));
        el.style.left = `${tokenData.xPercent}%`;
        el.style.top = `${tokenData.yPercent}%`;
      };

      const onPointerUp = (upEvt) => {
        el.classList.remove("is-dragging");
        if (el.hasPointerCapture(upEvt.pointerId)) {
          el.releasePointerCapture(upEvt.pointerId);
        }
        el.removeEventListener("pointermove", onPointerMove);
        el.removeEventListener("pointerup", onPointerUp);
      };

      el.addEventListener("pointermove", onPointerMove);
      el.addEventListener("pointerup", onPointerUp);
    });

    freePitch.appendChild(el);
  });
}

clearLineupBtn?.addEventListener("click", () => {
  lineupItems = [];
  updateKpis();
  renderFreePitch();
});

saveLineupBtn?.addEventListener("click", async () => {
  const title = lineupTitleInput.value.trim() || `تشكيلة ${new Intl.DateTimeFormat("en-GB").format(new Date())}`;
  const cleanItems = lineupItems.map((item) => ({
    tokenId: String(item.tokenId || `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    playerId: String(item.playerId || ""),
    name: String(item.name || "لاعب"),
    number: item.number || "",
    rating: statValue(item.rating, 80),
    photo: String(item.photo || ""),
    role: String(item.role || "ST").toUpperCase(),
    xPercent: Number(item.xPercent) || 50,
    yPercent: Number(item.yPercent) || 50
  }));

  saveLineupBtn.disabled = true;
  const oldLabel = saveLineupBtn.textContent;
  saveLineupBtn.textContent = "جاري الحفظ...";

  try {
    await setDoc(doc(db, "lineups", "active"), {
      title,
      items: cleanItems,
      tokenScale: lineupTokenScale,
      updatedAt: Date.now()
    });

    await addDoc(collection(db, "savedLineups"), {
      title,
      items: cleanItems,
      tokenScale: lineupTokenScale,
      createdAt: Date.now()
    });

    lineupTitleInput.value = title;
    alert("تم حفظ التشكيلة بنجاح وإضافتها إلى التشكيلات المحفوظة.");
  } catch (err) {
    console.error("خطأ حفظ التشكيلة:", err);
    alert("تعذر حفظ التشكيلة في Firestore. تحقق من الاتصال وقواعد قاعدة البيانات.");
  } finally {
    saveLineupBtn.disabled = false;
    saveLineupBtn.textContent = oldLabel;
  }
});

function renderSavedLineups() {
  if (!savedLineupsList) return;
  savedLineupsList.innerHTML = "";

  if (!savedLineupsDocs.length) {
    savedLineupsList.innerHTML = "<p class='showcase-empty'>لا توجد تشكيلات محفوظة بعد. رتّب لاعبيك واضغط \"حفظ التشكيلة\".</p>";
    return;
  }

  savedLineupsDocs.forEach((docSnap) => {
    const data = docSnap.data();
    const items = Array.isArray(data.items) ? data.items : [];
    const createdText = data.createdAt
      ? new Intl.DateTimeFormat("ar-u-nu-latn", {
          day: "numeric",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false
        }).format(new Date(data.createdAt))
      : "";

    const card = document.createElement("div");
    card.className = "saved-lineup-card";
    card.innerHTML = `
      <div>
        <div class="showcase-title">
          <span>${data.title || "تشكيلة محفوظة"}</span>
          <span class="club-tag">${items.length} لاعب</span>
        </div>
        ${createdText ? `<div class="showcase-sub">تاريخ الحفظ: ${createdText}</div>` : ""}
      </div>
      <div class="saved-lineup-actions">
        <button type="button" class="btn-outline load-lineup-btn" style="padding:6px 12px; font-size:12px;">تحميل للملعب</button>
        <button type="button" class="btn-danger-sm del-lineup-btn">حذف</button>
      </div>
    `;

    card.querySelector(".load-lineup-btn").addEventListener("click", () => {
      lineupTitleInput.value = data.title || "التشكيلة الحرة";
      lineupItems = items.map((it) => ({ ...it }));
      if (typeof data.tokenScale === "number") {
        applyLineupTokenScale(data.tokenScale);
      }
      renderFreePitch();
      updateKpis();
      freePitch?.scrollIntoView({ behavior: "smooth" });
    });

    card.querySelector(".del-lineup-btn").addEventListener("click", async () => {
      if (!confirm(`حذف التشكيلة "${data.title || "المحددة"}"؟`)) return;
      try {
        await deleteDoc(doc(db, "savedLineups", docSnap.id));
      } catch (err) {
        console.error("خطأ حذف التشكيلة المحفوظة:", err);
        alert("تعذر حذف التشكيلة.");
      }
    });

    savedLineupsList.appendChild(card);
  });
}

// الحجوزات وتأكيد الحضور
const bookingForm = document.getElementById("booking-form");
const bookingsContainer = document.getElementById("bookings-container");
const bookingDateInput = document.getElementById("booking-date");
const bookingTimeInput = document.getElementById("booking-time");
const timeMinusHourBtn = document.getElementById("time-minus-hour-btn");
const timePlusHourBtn = document.getElementById("time-plus-hour-btn");

function setBookingDateOffset(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  bookingDateInput.value = `${year}-${month}-${day}`;
}

function shiftBookingTimeByHours(deltaHours) {
  const raw = bookingTimeInput.value || "18:00";
  const [hStr, mStr] = raw.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  const safeH = Number.isFinite(h) ? h : 18;
  const safeM = Number.isFinite(m) ? m : 0;
  const nextH = (safeH + deltaHours + 24) % 24;
  bookingTimeInput.value = `${String(nextH).padStart(2, "0")}:${String(safeM).padStart(2, "0")}`;
}

timeMinusHourBtn?.addEventListener("click", () => shiftBookingTimeByHours(-1));
timePlusHourBtn?.addEventListener("click", () => shiftBookingTimeByHours(1));

document.querySelectorAll(".quick-date-btn").forEach((button) => {
  button.addEventListener("click", () => {
    setBookingDateOffset(Number(button.dataset.offset || 0));
  });
});

document.querySelectorAll(".quick-time-btn").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.time) {
      bookingTimeInput.value = button.dataset.time;
    }
  });
});

setBookingDateOffset(0);
bookingTimeInput.value = "18:00";

bookingForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const stadium = document.getElementById("booking-stadium").value.trim();
  const area = document.getElementById("booking-area").value.trim();
  const date = bookingDateInput.value;
  const time = bookingTimeInput.value;
  const notes = document.getElementById("booking-notes").value.trim();

  if (!stadium || !area || !date || !time) {
    alert("أكمل الملعب والمكان والتاريخ والوقت قبل الحجز.");
    return;
  }

  try {
    await addDoc(collection(db, "bookings"), {
      stadium,
      area,
      date,
      time,
      dateTime: `${date}T${time}:00`,
      notes,
      attendance: {},
      createdAt: Date.now()
    });
    bookingForm.reset();
    setBookingDateOffset(0);
    bookingTimeInput.value = "18:00";
  } catch (err) {
    console.error("خطأ إضافة الحجز:", err);
    alert("تعذر إضافة الحجز. تحقق من الاتصال وقواعد Firestore.");
  }
});

function formatBookingDateParts(b) {
  const rawDate = b.dateTime || (b.time && b.date ? `${b.date}T${b.time}` : (b.date ? `${b.date}T12:00:00` : ""));
  const bookingDate = rawDate ? new Date(rawDate) : null;
  const dateLabel = bookingDate && !Number.isNaN(bookingDate.getTime())
    ? new Intl.DateTimeFormat("ar-u-nu-latn", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(bookingDate)
    : "موعد غير محدد";
  const timeLabel = b.time || (b.dateTime && bookingDate && !Number.isNaN(bookingDate.getTime())
    ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false }).format(bookingDate)
    : "");
  return { dateLabel, timeLabel };
}

function renderBookings() {
  bookingsContainer.innerHTML = "";
  if (!bookingsDocs.length) {
    bookingsContainer.innerHTML = "<p class='showcase-empty'>لا توجد حجوزات مسجلة حالياً.</p>";
    return;
  }

  bookingsDocs.forEach((docSnap) => {
    const b = docSnap.data();
    const bookingId = docSnap.id;
    const attendance = b.attendance || {};

    let yesCount = 0;
    let maybeCount = 0;
    let noCount = 0;
    Object.values(attendance).forEach((status) => {
      if (status === "yes") yesCount += 1;
      else if (status === "maybe") maybeCount += 1;
      else if (status === "no") noCount += 1;
    });

    const { dateLabel, timeLabel } = formatBookingDateParts(b);

    const card = document.createElement("div");
    card.className = "booking-item-card";
    card.innerHTML = `
      <div class="booking-head">
        <div>
          <div class="showcase-title">
            <span>ملعب: ${b.stadium}</span>
            <span class="club-tag">المكان: ${b.area}</span>
          </div>
          <div class="booking-date-label">${dateLabel}${timeLabel ? ` • الساعة ${timeLabel}` : ""}</div>
          ${b.notes ? `<div class="showcase-sub">ملاحظة: ${b.notes}</div>` : ""}
        </div>
        <button type="button" class="btn-danger-sm del-booking-btn">حذف الحجز</button>
      </div>
      <div class="attendance-counts" aria-label="ملخص الحضور">
        <div class="attendance-count count-yes"><strong>${yesCount}</strong><span>حاضر</span></div>
        <div class="attendance-count count-maybe"><strong>${maybeCount}</strong><span>محتمل</span></div>
        <div class="attendance-count count-no"><strong>${noCount}</strong><span>معتذر</span></div>
      </div>
      <div class="rsvp-list"></div>
    `;

    card.querySelector(".del-booking-btn").addEventListener("click", async () => {
      if (!confirm("حذف هذا الحجز؟")) return;
      try {
        await deleteDoc(doc(db, "bookings", bookingId));
      } catch (err) {
        console.error("خطأ حذف الحجز:", err);
        alert("تعذر حذف الحجز. تحقق من الاتصال وقواعد Firestore.");
      }
    });

    const rsvpList = card.querySelector(".rsvp-list");
    if (!playersData.length) {
      rsvpList.innerHTML = "<p class='mini-hint'>أضف لاعبين أولاً ليتمكنوا من تأكيد حضورهم.</p>";
    } else {
      playersData.forEach((p) => {
        const current = attendance[String(p.id)] || "";
        const row = document.createElement("div");
        row.className = "player-rsvp-row";
        row.innerHTML = `
          <span><strong>${p.name}</strong> ${p.number ? `<span class="club-tag">#${p.number}</span>` : ""}</span>
          <div class="rsvp-btns">
            <button type="button" data-val="yes" class="${current === "yes" ? "is-yes" : ""}">حاضر</button>
            <button type="button" data-val="maybe" class="${current === "maybe" ? "is-maybe" : ""}">محتمل</button>
            <button type="button" data-val="no" class="${current === "no" ? "is-no" : ""}">معتذر</button>
          </div>
        `;

        row.querySelectorAll("button").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const val = btn.getAttribute("data-val");
            try {
              await updateDoc(doc(db, "bookings", bookingId), {
                [`attendance.${String(p.id)}`]: val
              });
            } catch (err) {
              console.error("خطأ تحديث الحضور:", err);
              alert("تعذر تحديث حالة الحضور.");
            }
          });
        });

        rsvpList.appendChild(row);
      });
    }

    bookingsContainer.appendChild(card);
  });
}

// المباريات والأخبار والإعدادات
const matchForm = document.getElementById("match-form");
const matchesList = document.getElementById("matches-list");
const matchDayInput = document.getElementById("match-day");
const matchMonthInput = document.getElementById("match-month");
const matchYearInput = document.getElementById("match-year");

function setDefaultMatchDateParts() {
  const now = new Date();
  if (matchDayInput) matchDayInput.value = String(now.getDate());
  if (matchMonthInput) matchMonthInput.value = String(now.getMonth() + 1);
  if (matchYearInput) matchYearInput.value = String(now.getFullYear());
}

setDefaultMatchDateParts();

function buildMatchDateFromParts() {
  const day = Number(matchDayInput?.value);
  const month = Number(matchMonthInput?.value);
  const year = Number(matchYearInput?.value);

  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;

  const candidate = new Date(year, month - 1, day);
  if (
    candidate.getFullYear() !== year ||
    candidate.getMonth() !== month - 1 ||
    candidate.getDate() !== day
  ) {
    return null;
  }

  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

matchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const opponent = document.getElementById("match-opponent").value.trim();
  const date = buildMatchDateFromParts();
  const score = document.getElementById("match-score").value.trim() || "لم تلعب";
  const status = document.getElementById("match-status").value.trim() || "قادمة";

  if (!opponent) return;
  if (!date) {
    alert("أدخل يوماً وشهراً وسنة صحيحة لتاريخ المباراة.");
    return;
  }

  try {
    await addDoc(collection(db, "matches"), { opponent, date, score, status, createdAt: Date.now() });
    matchForm.reset();
    document.getElementById("match-status").value = "قادمة";
    setDefaultMatchDateParts();
  } catch (err) {
    console.error("خطأ حفظ المباراة:", err);
    alert("تعذر حفظ المباراة. تحقق من الاتصال وقواعد Firestore.");
  }
});

function renderMatches() {
  matchesList.innerHTML = "";
  if (!matchesDocs.length) {
    matchesList.innerHTML = "<p class='showcase-empty'>لا توجد مباريات مسجلة بعد.</p>";
    return;
  }
  matchesDocs.forEach((d) => {
    const m = d.data();
    const row = document.createElement("div");
    row.className = "showcase-card";
    row.innerHTML = `
      <div class="showcase-head">
        <div>
          <div class="showcase-title">
            <span>AL-AQAB SC vs ${m.opponent}</span>
            <span class="club-tag">${m.status}</span>
          </div>
          <div class="showcase-sub">التاريخ: ${m.date} • النتيجة: <strong>${m.score}</strong></div>
        </div>
        <button type="button" class="btn-danger-sm">حذف</button>
      </div>
    `;
    row.querySelector("button").addEventListener("click", async () => {
      try {
        await deleteDoc(doc(db, "matches", d.id));
      } catch (err) {
        console.error("خطأ حذف المباراة:", err);
        alert("تعذر حذف المباراة. تحقق من الاتصال والصلاحيات.");
      }
    });
    matchesList.appendChild(row);
  });
}

const newsForm = document.getElementById("news-form");
const newsList = document.getElementById("news-list");

newsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = document.getElementById("news-title").value.trim();
  const tag = document.getElementById("news-tag").value.trim() || "إعلان";
  const body = document.getElementById("news-body").value.trim();
  if (!title || !body) return;

  try {
    await addDoc(collection(db, "news"), { title, tag, body, createdAt: Date.now() });
    newsForm.reset();
    document.getElementById("news-tag").value = "إعلان";
  } catch (err) {
    console.error("خطأ نشر الخبر:", err);
    alert("تعذر نشر الخبر. تحقق من الاتصال وقواعد Firestore.");
  }
});

function renderNews() {
  newsList.innerHTML = "";
  if (!newsDocs.length) {
    newsList.innerHTML = "<p class='showcase-empty'>لا توجد أخبار منشورة بعد.</p>";
    return;
  }
  newsDocs.forEach((d) => {
    const n = d.data();
    const row = document.createElement("div");
    row.className = "showcase-card";
    row.innerHTML = `
      <div class="showcase-head">
        <div>
          <div class="showcase-title">
            <span>${n.title}</span>
            <span class="club-tag">${n.tag}</span>
          </div>
          <div class="showcase-sub">${n.body}</div>
        </div>
        <button type="button" class="btn-danger-sm">حذف</button>
      </div>
    `;
    row.querySelector("button").addEventListener("click", async () => {
      try {
        await deleteDoc(doc(db, "news", d.id));
      } catch (err) {
        console.error("خطأ حذف الخبر:", err);
        alert("تعذر حذف الخبر. تحقق من الاتصال والصلاحيات.");
      }
    });
    newsList.appendChild(row);
  });
}

const settingsForm = document.getElementById("settings-form");
settingsForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const clubName = document.getElementById("club-name-input").value.trim() || "AL-AQAB SC";
  const clubMotto = document.getElementById("club-motto-input").value.trim();
  try {
    await setDoc(doc(db, "clubSettings", "main"), { clubName, clubMotto, updatedAt: Date.now() }, { merge: true });
    alert("تم حفظ إعدادات النادي.");
  } catch (err) {
    console.error("خطأ حفظ إعدادات النادي:", err);
    alert("تعذر حفظ الإعدادات. تحقق من الاتصال وقواعد Firestore.");
  }
});

// تحديث ملخص الرئيسية
function updateKpis() {
  document.getElementById("kpi-players-count").textContent = String(playersData.length);
  document.getElementById("kpi-lineup-count").textContent = String(lineupItems.length);
  document.getElementById("kpi-bookings-count").textContent = String(bookingsDocs.length);
  document.getElementById("kpi-matches-count").textContent = String(matchesDocs.length);

  const latestBookingEl = document.getElementById("overview-latest-booking");
  if (bookingsDocs.length) {
    const b = bookingsDocs[0].data();
    const { dateLabel, timeLabel } = formatBookingDateParts(b);
    latestBookingEl.innerHTML = `
      <div class="showcase-title"><span>${b.stadium}</span><span class="club-tag">${b.area}</span></div>
      <div class="booking-date-label">${dateLabel}${timeLabel ? ` • الساعة ${timeLabel}` : ""}</div>
    `;
  } else {
    latestBookingEl.textContent = "لا توجد حجوزات بعد.";
  }

  const latestNewsEl = document.getElementById("overview-latest-news");
  if (newsDocs.length) {
    const n = newsDocs[0].data();
    latestNewsEl.innerHTML = `
      <div class="showcase-title"><span>${n.title}</span><span class="club-tag">${n.tag}</span></div>
      <div class="showcase-sub">${n.body}</div>
    `;
  } else {
    latestNewsEl.textContent = "لا توجد أخبار منشورة بعد.";
  }
}

// مستمعات Firestore اللحظية
onSnapshot(
  query(collection(db, "players"), orderBy("createdAt", "desc")),
  (snap) => {
    playersData = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    markFirestoreReadOk("اللاعبين");
    renderPlayersCards();
    renderLineupSquad();
    renderBookings();
    updateKpis();
  },
  (err) => {
    markFirestoreReadError("اللاعبين", err);
  }
);

onSnapshot(doc(db, "lineups", "active"), (snap) => {
  markFirestoreReadOk("التشكيلة");
  if (snap.exists()) {
    const data = snap.data();
    if (typeof data.title === "string") lineupTitleInput.value = data.title;
    if (typeof data.tokenScale === "number") {
      applyLineupTokenScale(data.tokenScale);
    }
    if (Array.isArray(data.items)) {
      lineupItems = data.items;
      renderFreePitch();
    }
    updateKpis();
  }
}, (err) => markFirestoreReadError("التشكيلة", err));

onSnapshot(query(collection(db, "savedLineups"), orderBy("createdAt", "desc")), (snap) => {
  markFirestoreReadOk("التشكيلات المحفوظة");
  savedLineupsDocs = snap.docs;
  renderSavedLineups();
}, (err) => markFirestoreReadError("التشكيلات المحفوظة", err));

onSnapshot(query(collection(db, "bookings"), orderBy("createdAt", "desc")), (snap) => {
  markFirestoreReadOk("الحجوزات");
  bookingsDocs = snap.docs;
  renderBookings();
  updateKpis();
}, (err) => markFirestoreReadError("الحجوزات", err));

onSnapshot(query(collection(db, "matches"), orderBy("createdAt", "desc")), (snap) => {
  markFirestoreReadOk("المباريات");
  matchesDocs = snap.docs;
  renderMatches();
  updateKpis();
}, (err) => markFirestoreReadError("المباريات", err));

onSnapshot(query(collection(db, "news"), orderBy("createdAt", "desc")), (snap) => {
  markFirestoreReadOk("الأخبار");
  newsDocs = snap.docs;
  renderNews();
  updateKpis();
}, (err) => markFirestoreReadError("الأخبار", err));

onSnapshot(doc(db, "clubSettings", "main"), (snap) => {
  markFirestoreReadOk("إعدادات النادي");
  if (!snap.exists()) return;
  const s = snap.data();
  if (s.clubName) {
    document.getElementById("hero-club-name").textContent = `مرحباً بكم في منصة ${s.clubName}`;
    document.getElementById("club-name-input").value = s.clubName;
  }
  if (s.clubMotto) {
    document.getElementById("hero-club-motto").textContent = s.clubMotto;
    document.getElementById("club-motto-input").value = s.clubMotto;
  }
}, (err) => markFirestoreReadError("إعدادات النادي", err));