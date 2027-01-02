// ===================== TopStone Fabric Selector =====================
const SUPABASE_URL = "https://cejgurbaweucfpuzvdpw.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNlamd1cmJhd2V1Y2ZwdXp2ZHB3Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM5OTM5NDYsImV4cCI6MjA5OTU2OTk0Nn0.XuxVRqjznvt5xS1u9Xx1-Fe7qy4yCGUpTKr0XesxrCE";
const BUCKET_FABRICS = "topstone-fabrics";
const BUCKET_PRODUCTS = "topstone-products";
const BUCKET_PADS = "topstone-pads";
const BUCKET_EYEWEAR = "topstone-eyewear";
const BUCKET_TEMPLATES = "topstone-templates";
const BUCKET_MATERIALS = "topstone-materials";

const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const PRODUCT_TYPES = [
  { value: "jersey", label: "Jersey" },
  { value: "bib", label: "Bib" },
  { value: "medias", label: "Socks" },
  { value: "guantes", label: "Gloves" },
  { value: "chaleco", label: "Vest" },
  { value: "jacket", label: "Jacket" },
  { value: "casquette", label: "Cap" },
  { value: "run_short", label: "Run Short" },
  { value: "run_shirt", label: "Run Shirt" },
  { value: "speedsuit", label: "Speedsuit" },
];

const SIZE_OPTIONS = ["2XS", "XS", "S", "M", "L", "XL", "2XL", "3XL"];
const GENDER_OPTIONS = ["Men", "Women", "Unisex"];
// Product codes are BASE + gender letter (e.g. base "TP-BIB001" -> code "TP-BIB001M").
// This lets a Men's/Women's pair of the same design share one base number instead of
// consuming two — see "+ Add Variant" in saveProduct(), which reuses the parent's base_code.
function genderCodeLetter(g) {
  if (g === "Men") return "M";
  if (g === "Women") return "W";
  return "";
}

// fabricFunctions is now DB-backed (topstone_fabric_functions) instead of a hardcoded list,
// so the user can add/rename/delete characteristics from the UI. Loaded via loadFabricFunctions().
let fabricFunctions = []; // [{id, name, sort_order}]

// Pad/chamois characteristics — used by the Pads catalog (topstone_pads), a peer catalog to
// Fabrics: pads are assigned into products by zone (see productZoneRows), not created as products
// themselves. Terminology based on Elastic Interface's own product literature (chamois-design
// and long-distance-pad guides at elasticinterface.com).
const PAD_GENDER_OPTIONS = ["Men", "Women", "Unisex", "Kids"];
const PAD_DENSITY_OPTIONS = ["Adaptive (~80 kg/m³)", "Medium (~110 kg/m³)", "High / HCS (~200 kg/m³)", "Multi-density"];
const PAD_FOAM_OPTIONS = ["Closed cell", "Open cell", "Hybrid (HCS: closed + open)", "Reticulated (3-layer sandwich)"];
const PAD_TOPSHEET_OPTIONS = ["Standard breathable", "Super Air Layer (perforated)", "Air Mapping (foam-free zones)"];
const PAD_USAGE_OPTIONS = ["Road", "Gravel", "MTB", "Triathlon / TT", "Ultra-distance / Ultracycling"];
const PAD_HOURS_OPTIONS = ["Up to 3h", "3-5h", "5-8h", "8h+ / Ultra"];
const PAD_ATTACHMENT_OPTIONS = ["Sewn-in", "Heat-sealed / bonded"];
const PAD_TREATMENT_OPTIONS = ["Antibacterial", "Quick-dry", "Thermal control", "Anti-chafe (wings)"];

// Materials catalog (topstone_materials) — bands/grippers and zippers sourced from our own
// factory's public materials listing (tarstone.com). A peer catalog to Fabrics/Pads: assigned
// into products as a simple list (see productMaterialRows), not created as products themselves.
const MATERIAL_CATEGORIES = [
  { value: "bands_gripper", label: "Bands & Gripper" },
  { value: "zipper", label: "Zippers" },
];
function materialCategoryLabel(v) { return (MATERIAL_CATEGORIES.find(c => c.value === v) || {}).label || v || "—"; }

let fabrics = [];       // cache: [{...fabric, images:[url,...]}]
let pads = [];           // cache: [{...pad}] — topstone_pads, assigned into products by zone
let eyewear = [];        // cache: [{...eyewear model, images:[url,...], variants:[...]}]
let companyProfile = null;
let clients = [];
let products = [];      // [{...product, client_name, zone_count, file_count}]
let templates = [];     // [{...template}] — factory PSD base patterns, topstone_templates
let materials = [];     // [{...material}] — topstone_materials (bands/grippers, zippers)

// ---------- helpers ----------
function $(sel, root) { return (root || document).querySelector(sel); }
function $all(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
// builds a JS array-literal string of image URLs, safe to embed inside an onclick="" attribute,
// so a gallery of photos can be passed whole into openImageLightbox() for prev/next navigation.
function jsUrlArray(urls) {
  return "[" + (urls || []).map(u => `'${esc(u)}'`).join(",") + "]";
}
function toast(msg, isErr) {
  const t = document.createElement("div");
  t.className = "toast" + (isErr ? " err" : "");
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4200);
}
function fmtDate(s) {
  if (!s) return "—";
  const d = new Date(s);
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}
function gradeClass(g) {
  if (g === "Premium") return "premium";
  if (g === "Mid-range") return "mid";
  if (g === "Basic") return "basic";
  return "none";
}
function slugFile(name) {
  return name.replace(/[^A-Za-z0-9._-]+/g, "_");
}
async function uploadFile(bucket, path, file) {
  const { error } = await sb.storage.from(bucket).upload(path, file, { upsert: true, contentType: file.type || undefined });
  if (error) throw error;
  const { data } = sb.storage.from(bucket).getPublicUrl(path);
  return data.publicUrl;
}
async function removeStorageObject(bucket, url) {
  try {
    const marker = `/object/public/${bucket}/`;
    const idx = url.indexOf(marker);
    if (idx === -1) return;
    const path = decodeURIComponent(url.slice(idx + marker.length));
    await sb.storage.from(bucket).remove([path]);
  } catch (e) { /* best effort */ }
}
function fileKind(name) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (["jpg", "jpeg", "png", "webp", "gif"].includes(ext)) return "photo";
  if (ext === "pdf") return "pdf";
  if (ext === "psd") return "psd";
  if (ext === "ai") return "ai";
  return "other";
}
function fileIcon(kind) {
  return { photo: "🖼️", pdf: "📄", psd: "🎨", ai: "🖊️", other: "📎" }[kind] || "📎";
}
function closeAllModals() { $all(".modal-bg").forEach(m => m.classList.remove("show")); }

// ---------- image lightbox (with optional prev/next when opened from a gallery) ----------
let lightboxImages = [];
let lightboxIndex = 0;
function openImageLightbox(url, list, idx) {
  const gallery = Array.isArray(list) && list.length ? list : (url ? [url] : []);
  if (!gallery.length) return;
  lightboxImages = gallery;
  lightboxIndex = typeof idx === "number" && idx >= 0 && idx < gallery.length ? idx : Math.max(0, gallery.indexOf(url));
  renderLightboxFrame();
  $("#modal-img-lightbox").classList.add("show");
}
function renderLightboxFrame() {
  $("#lightbox-img").src = lightboxImages[lightboxIndex] || "";
  const multi = lightboxImages.length > 1;
  $("#lightbox-prev").style.display = multi ? "flex" : "none";
  $("#lightbox-next").style.display = multi ? "flex" : "none";
  $("#lightbox-counter").style.display = multi ? "block" : "none";
  $("#lightbox-counter").textContent = multi ? `${lightboxIndex + 1} / ${lightboxImages.length}` : "";
}
function lightboxPrev() {
  if (lightboxImages.length < 2) return;
  lightboxIndex = (lightboxIndex - 1 + lightboxImages.length) % lightboxImages.length;
  renderLightboxFrame();
}
function lightboxNext() {
  if (lightboxImages.length < 2) return;
  lightboxIndex = (lightboxIndex + 1) % lightboxImages.length;
  renderLightboxFrame();
}
function closeLightbox() { $("#modal-img-lightbox").classList.remove("show"); }
document.addEventListener("keydown", e => {
  if (!$("#modal-img-lightbox").classList.contains("show")) return;
  if (e.key === "ArrowLeft") lightboxPrev();
  else if (e.key === "ArrowRight") lightboxNext();
  else if (e.key === "Escape") closeLightbox();
});
$all(".modal-bg").forEach(m => m.addEventListener("click", e => { if (e.target === m) m.classList.remove("show"); }));

// ---------- nav ----------
function switchView(view) {
  $all(".nav-item").forEach(i => i.classList.toggle("active", i.dataset.view === view));
  $all(".view").forEach(v => v.classList.remove("active"));
  const el = $("#view-" + view);
  if (el) el.classList.add("active");
}
$all(".nav-item").forEach(item => {
  item.addEventListener("click", () => switchView(item.dataset.view));
});

// =====================================================================
// FABRICS
// =====================================================================
async function loadFabrics() {
  $("#fabric-grid").innerHTML = '<div class="empty">Loading fabrics…</div>';
  const { data: fdata, error: ferr } = await sb.from("topstone_fabrics").select("*").order("code");
  if (ferr) { toast("Error loading fabrics: " + ferr.message, true); return; }
  const { data: idata, error: ierr } = await sb.from("topstone_fabric_images").select("*").order("sort_order");
  if (ierr) { toast("Error loading images: " + ierr.message, true); return; }
  const { data: cdata, error: cerr } = await sb.from("topstone_fabric_colors").select("*").order("sort_order");
  if (cerr) { toast("Error loading colors: " + cerr.message, true); return; }
  const imgMap = {};
  (idata || []).forEach(row => {
    (imgMap[row.fabric_id] = imgMap[row.fabric_id] || []).push(row.url);
  });
  const colorMap = {};
  (cdata || []).forEach(row => {
    (colorMap[row.fabric_id] = colorMap[row.fabric_id] || []).push(row);
  });
  fabrics = (fdata || []).map(f => ({ ...f, images: imgMap[f.id] || [], colors: colorMap[f.id] || [] }));
  renderFabricStats();
  populateFuncFilter();
  renderFabrics();
}

function populateFuncFilter() {
  const sel = $("#f-func");
  if (!sel) return;
  const current = sel.value;
  const known = fabricFunctions.map(f => f.name);
  const found = new Set();
  fabrics.forEach(f => (f.functions || []).forEach(fn => found.add(fn)));
  // keep the known list first (in a sensible order), then any custom/orphan tags found in the data
  const ordered = known.filter(fn => found.has(fn)).concat([...found].filter(fn => !known.includes(fn)).sort());
  sel.innerHTML = '<option value="">All features</option>' + ordered.map(fn => `<option value="${esc(fn)}">${esc(fn)}</option>`).join("");
  sel.value = current;
}

// =====================================================================
// FABRIC FUNCTIONS (characteristics) — DB-backed master list
// =====================================================================
async function loadFabricFunctions() {
  const { data, error } = await sb.from("topstone_fabric_functions").select("*").order("sort_order");
  if (error) { toast("Error loading features: " + error.message, true); return; }
  fabricFunctions = data || [];
}
function openFuncManager() {
  renderFuncManager();
  closeAllModals();
  $("#modal-func-manager").classList.add("show");
}
function closeFuncManager() {
  closeAllModals();
  // if the fabric form is open behind it, refresh its tag-picker so new/renamed/deleted
  // characteristics show up immediately without losing the ones already selected
  const picker = $("#ff-functions");
  if (picker) {
    const onNames = $all("#ff-functions .tag-opt.on").map(t => t.dataset.tag);
    picker.innerHTML = fabricFunctions.map(fn => {
      const on = onNames.includes(fn.name);
      return `<span class="tag-opt ${on ? "on" : ""}" data-tag="${esc(fn.name)}" onclick="this.classList.toggle('on')">${esc(fn.name)}</span>`;
    }).join("");
  }
  populateFuncFilter();
}
function renderFuncManager() {
  $("#modal-func-manager-body").innerHTML = `
    <button class="close" onclick="closeFuncManager()">×</button>
    <h2>Fabric Features</h2>
    <div class="hint" style="margin:0 0 10px">Add, rename or delete the available features (Functionality). Renaming updates it across all fabrics that already have it assigned. Deleting removes it from those fabrics — the fabric itself is not deleted.</div>
    <div id="func-manager-rows">
      ${fabricFunctions.map(fn => `
        <div class="filepill" style="display:flex;gap:6px;align-items:center;width:100%;margin:0 0 6px 0;padding:6px 8px">
          <input value="${esc(fn.name)}" style="flex:1" id="func-name-${fn.id}" onkeydown="if(event.key==='Enter')renameFabricFunction('${fn.id}')">
          <button class="btn small" onclick="renameFabricFunction('${fn.id}')">Save</button>
          <button class="btn danger small" onclick="deleteFabricFunction('${fn.id}','${esc(fn.name).replace(/'/g, "\\'")}')">×</button>
        </div>`).join("") || '<div class="small">No features yet.</div>'}
    </div>
    <div style="display:flex;gap:6px;margin-top:12px">
      <input id="func-new-name" placeholder="New feature (e.g. Aero)" style="flex:1" onkeydown="if(event.key==='Enter')addFabricFunction()">
      <button class="btn primary small" onclick="addFabricFunction()">+ Add</button>
    </div>
    <div style="margin-top:16px"><button class="btn" onclick="closeFuncManager()">Close</button></div>
  `;
}
async function addFabricFunction() {
  const input = $("#func-new-name");
  const name = input.value.trim();
  if (!name) return;
  const nextOrder = fabricFunctions.length ? Math.max(...fabricFunctions.map(f => f.sort_order)) + 1 : 0;
  const { error } = await sb.from("topstone_fabric_functions").insert({ name, sort_order: nextOrder });
  if (error) { toast(error.code === "23505" ? "That feature already exists" : "Error: " + error.message, true); return; }
  await loadFabricFunctions();
  renderFuncManager();
  toast(`"${name}" added ✓`);
}
async function renameFabricFunction(id) {
  const fn = fabricFunctions.find(f => f.id === id);
  const input = $("#func-name-" + id);
  const newName = input.value.trim();
  if (!fn || !newName || newName === fn.name) return;
  const { error } = await sb.from("topstone_fabric_functions").update({ name: newName }).eq("id", id);
  if (error) { toast(error.code === "23505" ? "A feature with that name already exists" : "Error: " + error.message, true); input.value = fn.name; return; }
  const { error: cascErr } = await sb.rpc("topstone_rename_fabric_function", { p_old: fn.name, p_new: newName });
  if (cascErr) toast("Renamed, but there was an error updating the fabrics: " + cascErr.message, true);
  await loadFabricFunctions();
  await loadFabrics();
  renderFuncManager();
  toast(`Renamed to "${newName}" ✓`);
}
async function deleteFabricFunction(id, name) {
  if (!confirm(`Delete "${name}"? It will be removed from all fabrics that have it assigned (the fabrics themselves won't be deleted).`)) return;
  const { error: cascErr } = await sb.rpc("topstone_delete_fabric_function", { p_name: name });
  if (cascErr) { toast("Error: " + cascErr.message, true); return; }
  const { error } = await sb.from("topstone_fabric_functions").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  await loadFabricFunctions();
  await loadFabrics();
  renderFuncManager();
  toast(`"${name}" deleted ✓`);
}

function renderFabricStats() {
  const total = fabrics.length;
  const review = fabrics.filter(f => f.needs_review).length;
  const withImg = fabrics.filter(f => f.images.length).length;
  const newCount = fabrics.filter(f => f.is_new).length;
  const preferredCount = fabrics.filter(f => f.is_preferred).length;
  const cats = { tops: 0, bottoms: 0, others: 0 };
  fabrics.forEach(f => cats[f.category] = (cats[f.category] || 0) + 1);
  $("#fabric-stats").innerHTML = `
    <div class="stat"><b>${total}</b><span>Fabrics</span></div>
    <div class="stat"><b>${cats.tops}</b><span>Tops</span></div>
    <div class="stat"><b>${cats.bottoms}</b><span>Bottoms</span></div>
    <div class="stat"><b>${cats.others}</b><span>Others</span></div>
    <div class="stat"><b>${withImg}</b><span>With photo</span></div>
    <div class="stat"><b>${review}</b><span>To review</span></div>
    <div class="stat"><b>${newCount}</b><span>🆕 New</span></div>
    <div class="stat"><b>${preferredCount}</b><span>⭐ Preferred</span></div>`;
}

function renderFabrics() {
  const q = ($("#f-search").value || "").toLowerCase();
  const cat = $("#f-cat").value;
  const grade = $("#f-grade").value;
  const func = $("#f-func") ? $("#f-func").value : "";
  const review = $("#f-review").value;
  const isNew = $("#f-new") ? $("#f-new").value : "";
  const isPreferred = $("#f-preferred") ? $("#f-preferred").value : "";
  const sort = $("#f-sort").value;
  let rows = fabrics.filter(f => {
    if (cat && f.category !== cat) return false;
    if (grade && f.grade !== grade) return false;
    if (func && !(f.functions || []).includes(func)) return false;
    if (review === "1" && !f.needs_review) return false;
    if (review === "0" && f.needs_review) return false;
    if (isNew === "1" && !f.is_new) return false;
    if (isNew === "0" && f.is_new) return false;
    if (isPreferred === "1" && !f.is_preferred) return false;
    if (q) {
      const hay = [f.code, f.name, f.composition, f.specification, f.probable_use, (f.functions || []).join(" ")].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  if (sort === "compression") rows.sort((a, b) => (b.compression_score || 0) - (a.compression_score || 0));
  else if (sort === "stretch") rows.sort((a, b) => stretchEstimate(b.elastane_pct).score - stretchEstimate(a.elastane_pct).score);
  else if (sort === "opacity") rows.sort((a, b) => (opacityEstimate(b.gsm).score || 0) - (opacityEstimate(a.gsm).score || 0));
  else if (sort === "recent") rows.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at));
  else if (sort === "preferred") rows.sort((a, b) => (b.is_preferred === true) - (a.is_preferred === true) || a.code.localeCompare(b.code));
  else rows.sort((a, b) => a.code.localeCompare(b.code));

  const grid = $("#fabric-grid");
  if (!rows.length) { grid.innerHTML = '<div class="empty">No fabrics match those filters.</div>'; renderCompareBar(); return; }
  grid.innerHTML = rows.map(f => `
    <div class="card ${compareFabricIds.includes(f.id) ? "cmp-selected" : ""}">
      <div class="thumb" onclick="${f.images[0] ? `openImageLightbox('${esc(f.images[0])}', ${jsUrlArray(f.images)}, 0)` : `openFabricDetail('${f.id}')`}">${f.images[0] ? `<img loading="lazy" src="${esc(f.images[0])}">` : '<div class="noimg">No image</div>'}
        <span class="star-toggle" title="${f.is_preferred ? "Remove from preferred" : "Mark as preferred"}" onclick="event.stopPropagation();toggleFabricPreferred('${f.id}')">${f.is_preferred ? "⭐" : "☆"}</span>
      </div>
      <div class="body" onclick="openFabricDetail('${f.id}')">
        <div class="code">${esc(f.code)}</div>
        <div class="name">${esc(f.name)}</div>
        <div class="row-meta">
          <span class="badge cat-${f.category}">${f.category}</span>
          <span class="badge ${gradeClass(f.grade)}">${esc(f.grade)}</span>
          ${f.is_new ? '<span class="badge fresh">🆕 New</span>' : ""}
          ${f.is_preferred ? '<span class="badge preferred">⭐ Preferred</span>' : ""}
          ${f.needs_review ? '<span class="badge review">Review</span>' : ""}
        </div>
        <div class="small">${esc(f.specification || "—")}</div>
        ${f.colors.length ? `
        <div class="color-count-hover">
          🎨 ${f.colors.length} color${f.colors.length > 1 ? "s" : ""}
          <div class="color-tooltip">
            ${f.colors.map(c => `<div class="color-tooltip-item">${c.color_hex ? `<span class="swatch" style="background:${esc(c.color_hex)}"></span>` : ""}${esc(c.color_name)}</div>`).join("")}
          </div>
        </div>` : ""}
        <label class="cmp-check" onclick="event.stopPropagation()">
          <input type="checkbox" ${compareFabricIds.includes(f.id) ? "checked" : ""} onchange="toggleCompareFabric('${f.id}', this.checked)"> ⚖ Compare
        </label>
      </div>
    </div>`).join("");
  renderCompareBar();
}

function toggleCompareFabric(id, checked) {
  if (checked) {
    if (compareFabricIds.length >= 3) {
      toast("You can compare up to 3 fabrics at a time", true);
      renderFabrics();
      return;
    }
    if (!compareFabricIds.includes(id)) compareFabricIds.push(id);
  } else {
    compareFabricIds = compareFabricIds.filter(x => x !== id);
  }
  renderFabrics();
}
function removeFromCompare(id) {
  compareFabricIds = compareFabricIds.filter(x => x !== id);
  renderFabrics();
  if (compareFabricIds.length >= 2) openFabricCompare(); else closeAllModals();
}
function clearCompare() {
  compareFabricIds = [];
  renderFabrics();
}
function renderCompareBar() {
  const bar = $("#fabric-compare-bar");
  if (!bar) return;
  if (!compareFabricIds.length) { bar.classList.remove("show"); bar.innerHTML = ""; return; }
  const items = compareFabricIds.map(id => fabrics.find(f => f.id === id)).filter(Boolean);
  bar.classList.add("show");
  bar.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;flex:1">
      ${items.map(f => `
        <span class="cmp-chip">
          ${f.images[0] ? `<img src="${esc(f.images[0])}">` : ""}
          ${esc(f.code)}
          <button onclick="removeFromCompare('${f.id}')">×</button>
        </span>`).join("")}
    </div>
    <span class="small">${items.length}/3 selected</span>
    <button class="btn small" onclick="clearCompare()">Clear</button>
    <button class="btn primary small" ${items.length < 2 ? "disabled" : ""} onclick="openFabricCompare()">⚖ Compare (${items.length})</button>
  `;
}
// ---------- derived decision-support metrics (computed client-side, not stored) ----------
// The catalog's own compression_score is a curated 1-5 scale that clips anything
// heavily elastic (32%-70% elastane observed in the data) to the same "5.0 / Very high"
// bucket, hiding real differences between e.g. 44% vs 49% elastane. These helpers give a
// wider, continuous 0-100 read on stretch and on estimated opacity so similar fabrics can
// still be told apart.
function stretchEstimate(elastanePct) {
  const e = Number(elastanePct) || 0;
  // 60% elastane is treated as the practical ceiling for this catalog (max observed is 70%,
  // but that's a single outlier) so the 0-100 scale stays meaningful across the bulk of fabrics.
  const score = Math.max(0, Math.min(100, Math.round(e / 60 * 100)));
  let label;
  if (e <= 0) label = "None";
  else if (e < 15) label = "Low";
  else if (e < 27) label = "Medium";
  else if (e < 40) label = "High";
  else label = "Very high";
  return { score, label, pct: e };
}
function opacityEstimate(gsm) {
  const g = Number(gsm) || 0;
  if (g <= 0) return { score: null, label: "Not specified", gsm: 0 };
  // 300 g/m² is treated as the practical "fully opaque" reference point for this catalog.
  const score = Math.max(0, Math.min(100, Math.round(g / 300 * 100)));
  let label;
  if (g < 140) label = "Low";
  else if (g < 195) label = "Medium";
  else if (g < 235) label = "Medium-high";
  else label = "High";
  return { score, label, gsm: g };
}
function fitGuidance(f) {
  const st = stretchEstimate(f.elastane_pct);
  const op = opacityEstimate(f.gsm);
  if (op.score != null && op.score >= 60 && st.score <= 45) {
    return "Opaque with low/moderate stretch — a more relaxed, less compressive fit. Usually the better pick for larger body types or anyone who shouldn't be squeezed.";
  }
  if (st.score >= 65) {
    return "Very high stretch — a snug, compressive fit. Great for fitted/athletic cuts, but less forgiving on fuller body types.";
  }
  if (op.score != null && op.score < 35 && st.score < 35) {
    return "Light weight and low stretch — some see-through risk under tension; better as a lining or low-compression layer than a standalone main fabric.";
  }
  return "Balanced stretch and coverage — works for most standard fits.";
}
function cmpBarHtml(score) {
  if (score == null) return "";
  return `<div class="cmp-bar-wrap"><div class="cmp-bar"><div class="cmp-bar-fill" style="width:${score}%"></div></div></div>`;
}

function openFabricCompare() {
  const items = compareFabricIds.map(id => fabrics.find(f => f.id === id)).filter(Boolean);
  if (items.length < 2) { toast("Select at least 2 fabrics to compare", true); return; }
  const rows = [
    { label: "Category", get: f => f.category },
    { label: "Grade", get: f => f.grade },
    { label: "Status", get: f => [f.is_new ? "🆕 New" : "", f.is_preferred ? "⭐ Preferred" : "", f.needs_review ? "Review" : ""].filter(Boolean).join(" · ") },
    { label: "Specification", get: f => f.specification },
    { label: "Composition", get: f => f.composition },
    {
      label: "Stretch (elastane)",
      get: f => { const s = stretchEstimate(f.elastane_pct); return `${s.label} — ${s.pct}%`; },
      bar: f => stretchEstimate(f.elastane_pct).score,
    },
    {
      label: "Estimated opacity (from GSM)",
      get: f => { const o = opacityEstimate(f.gsm); return o.score == null ? "Not specified" : `${o.label} — ${o.gsm} g/m²`; },
      bar: f => opacityEstimate(f.gsm).score,
    },
    { label: "Compression (catalog label)", get: f => (f.compression_label || "") + (f.compression_score != null ? ` (${f.compression_score}/5)` : "") },
    { label: "Probable use", get: f => f.probable_use },
    { label: "Features", get: f => (f.functions || []).join(", ") },
    { label: "Fit guidance", get: f => fitGuidance(f) },
    { label: "Technical analysis", get: f => f.technical_analysis },
    { label: "Description", get: f => f.description },
  ];
  const norm = v => String(v ?? "").trim().toLowerCase();
  const tableRows = rows.map(r => {
    const vals = items.map(f => { const v = r.get(f); return (v === "" || v == null) ? "—" : v; });
    const allSame = vals.every(v => norm(v) === norm(vals[0]));
    const cells = items.map((f, i) => {
      const bar = r.bar ? cmpBarHtml(r.bar(f)) : "";
      return `<td class="${allSame ? "" : "cmp-diff"}">${esc(vals[i])}${bar}</td>`;
    }).join("");
    return `<tr><td class="label">${esc(r.label)}</td>${cells}</tr>`;
  }).join("");
  $("#modal-fabric-compare-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>Compare Fabrics</h2>
    <div class="hint" style="margin:0 0 10px">Values highlighted in orange differ between the selected fabrics. "Stretch" and "Estimated opacity" are a wider 0-100 read computed from elastane % and GSM — unlike the catalog's 1-5 compression score, they don't clip very-stretchy fabrics together. "Fit guidance" is a rule-of-thumb estimate, not a lab measurement.</div>
    <div style="overflow-x:auto">
    <table class="cmp-table">
      <tr>
        <th>&nbsp;</th>
        ${items.map(f => `
        <th>
          ${f.images[0] ? `<img class="cmp-photo" src="${esc(f.images[0])}" onclick="openImageLightbox('${esc(f.images[0])}', ${jsUrlArray(f.images)}, 0)">` : '<div class="noimg" style="height:120px;display:flex;align-items:center;justify-content:center">No image</div>'}
          <div style="margin-top:6px;font-size:13px">${esc(f.code)}</div>
          <div class="small" style="font-weight:400">${esc(f.name)}</div>
        </th>`).join("")}
      </tr>
      ${tableRows}
    </table>
    </div>
    <div style="margin-top:16px;display:flex;gap:8px">
      <button class="btn" onclick="closeAllModals()">Close</button>
      <button class="btn danger" onclick="clearCompare();closeAllModals()">Clear comparison</button>
    </div>`;
  closeAllModals();
  $("#modal-fabric-compare").classList.add("show");
}

async function toggleFabricPreferred(id) {
  const f = fabrics.find(x => x.id === id);
  if (!f) return;
  const next = !f.is_preferred;
  f.is_preferred = next; // optimistic UI
  renderFabrics();
  const { error } = await sb.from("topstone_fabrics").update({ is_preferred: next }).eq("id", id);
  if (error) {
    f.is_preferred = !next;
    renderFabrics();
    toast("Error: " + error.message, true);
    return;
  }
  toast(next ? `${f.code} marked as preferred ⭐` : `${f.code} removed from preferred`);
}

function openFabricDetail(id) {
  const f = fabrics.find(x => x.id === id);
  if (!f) return;
  $("#modal-fabric-detail-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${esc(f.code)} <span style="color:var(--muted);font-weight:400">— ${esc(f.name)}</span></h2>
    <div class="row-meta">
      <span class="badge cat-${f.category}">${f.category}</span>
      <span class="badge ${gradeClass(f.grade)}">${esc(f.grade)}</span>
      ${f.is_new ? '<span class="badge fresh">🆕 New</span>' : ""}
      ${f.is_preferred ? '<span class="badge preferred">⭐ Preferred</span>' : ""}
      ${f.needs_review ? '<span class="badge review">To review</span>' : ""}
      ${(f.functions || []).map(x => `<span class="badge mid">${esc(x)}</span>`).join("")}
    </div>
    <div class="gallery">${f.images.length ? f.images.map((u, i) => `<img src="${esc(u)}" onclick="openImageLightbox('${esc(u)}', ${jsUrlArray(f.images)}, ${i})">`).join("") : '<div class="small">No photos uploaded yet.</div>'}</div>
    <div class="kv">
      <b>Specification</b><span>${esc(f.specification || "—")}</span>
      <b>Composition</b><span>${esc(f.composition || "—")}</span>
      <b>Stretch (elastane)</b><div>${stretchEstimate(f.elastane_pct).label} — ${esc(f.elastane_pct ?? 0)}%${cmpBarHtml(stretchEstimate(f.elastane_pct).score)}</div>
      <b>Estimated opacity (GSM)</b><div>${(() => { const o = opacityEstimate(f.gsm); return o.score == null ? "Not specified" : `${o.label} — ${o.gsm} g/m²${cmpBarHtml(o.score)}`; })()}</div>
      <b>Estimated compression</b><span>${esc(f.compression_label || "—")} (${f.compression_score ?? "—"}/5)</span>
      <b>Fit guidance</b><span>${esc(fitGuidance(f))}</span>
      <b>Probable use</b><span>${esc(f.probable_use || "—")}</span>
      <b>Technical analysis</b><span>${esc(f.technical_analysis || "—")}</span>
      <b>Description</b><span>${esc(f.description || "—")}</span>
      ${f.review_notes ? `<b>Review notes</b><span>${esc(f.review_notes)}</span>` : ""}
      <b>Source</b><span class="small">${esc(f.source_note || "—")}</span>
    </div>
    ${f.colors.length ? `
    <label style="margin-top:16px;display:block">Available colors (${f.colors.length})</label>
    <div class="pfz-list">
      ${f.colors.map(c => `
        <div class="pfz-item">
          ${c.image_url
            ? `<img src="${esc(c.image_url)}" style="width:44px;height:44px;object-fit:cover;border-radius:6px;cursor:zoom-in" onclick="openImageLightbox('${esc(c.image_url)}')">`
            : (c.color_hex
              ? `<span class="swatch" style="width:28px;height:28px;border-radius:6px;background:${esc(c.color_hex)}"></span>`
              : '<div style="width:44px;height:44px;background:#0b1219;border-radius:6px"></div>')}
          <div style="flex:1"><b>${esc(c.color_name)}</b>${c.notes ? `<div class="small">${esc(c.notes)}</div>` : ""}</div>
        </div>`).join("")}
    </div>` : ""}
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" onclick="closeAllModals();openFabricForm('${f.id}')">Edit</button>
      <button class="btn danger" onclick="deleteFabric('${f.id}')">Delete</button>
    </div>`;
  closeAllModals();
  $("#modal-fabric-detail").classList.add("show");
}

let compareFabricIds = []; // up to 3 fabric ids selected for side-by-side comparison

let pendingFabricImages = []; // File objects staged for upload on save
let pendingFabricRemovals = []; // urls to remove on save
let fabricExistingOrder = []; // ordered urls of currently-kept existing images (index 0 = main)
let fabricColorRows = []; // [{color_name, color_hex, notes, existingUrl, newFile}]

function openFabricForm(id) {
  const f = id ? fabrics.find(x => x.id === id) : null;
  pendingFabricImages = [];
  pendingFabricRemovals = [];
  fabricExistingOrder = f ? f.images.slice() : [];
  fabricColorRows = f ? f.colors.map(c => ({
    color_name: c.color_name, color_hex: c.color_hex || "", notes: c.notes || "",
    existingUrl: c.image_url || "", newFile: null,
  })) : [];
  $("#modal-fabric-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${f ? "Edit Fabric" : "Add Fabric"}</h2>
    <div class="formgrid">
      <div><label>Code *</label><input id="ff-code" value="${f ? esc(f.code) : ""}" ${f ? "disabled" : ""} placeholder="MN0099"></div>
      <div><label>Name</label><input id="ff-name" value="${f ? esc(f.name) : ""}"></div>
      <div><label>Category *</label>
        <select id="ff-cat">
          <option value="tops" ${f?.category === "tops" ? "selected" : ""}>Tops</option>
          <option value="bottoms" ${f?.category === "bottoms" ? "selected" : ""}>Bottoms</option>
          <option value="others" ${!f || f.category === "others" ? "selected" : ""}>Others</option>
        </select>
      </div>
      <div><label>Grade</label>
        <select id="ff-grade">
          ${["Premium", "Mid-range", "Basic", "Not specified"].map(g => `<option ${f?.grade === g ? "selected" : ""}>${g}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>Specification</label><input id="ff-spec" value="${f ? esc(f.specification) : ""}" placeholder="150CM*200G/㎡"></div>
      <div class="full"><label>Composition</label><input id="ff-comp" value="${f ? esc(f.composition) : ""}" placeholder="80%NYLON+20%ELASTANE"></div>
      <div class="full"><label>Description</label><textarea id="ff-desc" rows="3">${f ? esc(f.description) : ""}</textarea></div>
      <div><label>Probable use</label><input id="ff-role" value="${f ? esc(f.probable_use) : ""}"></div>
      <div><label>Estimated compression (1-5)</label><input id="ff-compscore" type="number" min="1" max="5" step="0.1" value="${f?.compression_score ?? ""}"></div>
      <div class="full" style="display:flex;gap:18px;align-items:center;margin:4px 0 8px">
        <label style="display:flex;align-items:center;gap:6px;margin:0;cursor:pointer"><input type="checkbox" id="ff-new" ${f?.is_new ? "checked" : ""} style="width:auto"> 🆕 New arrival</label>
        <label style="display:flex;align-items:center;gap:6px;margin:0;cursor:pointer"><input type="checkbox" id="ff-preferred" ${f?.is_preferred ? "checked" : ""} style="width:auto"> ⭐ Preferred</label>
      </div>
      <div class="full"><label>Technical analysis</label><textarea id="ff-analysis" rows="3">${f ? esc(f.technical_analysis) : ""}</textarea></div>
      <div class="full">
        <label>Functionality <a href="#" onclick="openFuncManager();return false" style="font-weight:400;font-size:11px;margin-left:8px">⚙ Manage features</a></label>
        <div class="tag-picker" id="ff-functions">
          ${fabricFunctions.map(fn => {
            const on = f && (f.functions || []).includes(fn.name);
            return `<span class="tag-opt ${on ? "on" : ""}" data-tag="${esc(fn.name)}" onclick="this.classList.toggle('on')">${esc(fn.name)}</span>`;
          }).join("")}
        </div>
      </div>
      <div class="full">
        <label>Available colors</label>
        <div class="hint" style="margin:0 0 6px">If this fabric comes in several colors under the same code, add them here — they're shown as a count on the card and in the detail view.</div>
        <div id="ff-colors"></div>
        <button type="button" class="btn small" onclick="addColorRow()">+ Add Color</button>
      </div>
      <div class="full">
        <label>Photos</label>
        <div class="hint" style="margin:0 0 6px">The first photo (marked "Main") is the one shown on the catalog card. Use the arrows to reorder, or "★ Main" to pick a different one.</div>
        <div id="ff-existing-imgs" class="gallery"></div>
        <input type="file" id="ff-file-input" multiple accept="image/*" onchange="stageFabricImages(this.files)">
        <div class="hint">You can select several photos. They upload on save, after the existing ones.</div>
        <div id="ff-staged-list"></div>
      </div>
      <div class="full" style="margin-top:16px;display:flex;gap:8px">
        <button class="btn primary" id="ff-save-btn" onclick="saveFabric('${f ? f.id : ""}')">Save</button>
        <button class="btn" onclick="closeAllModals()">Cancel</button>
      </div>
    </div>`;
  closeAllModals();
  $("#modal-fabric-form").classList.add("show");
  renderFabricExistingImages();
  renderColorRows();
}
function renderColorRows() {
  const el = $("#ff-colors");
  if (!el) return;
  el.innerHTML = fabricColorRows.map((c, i) => `
    <div class="color-row">
      <div><label style="margin:0 0 3px">Color</label>
        <input type="color" class="color-input" value="${c.color_hex || "#888888"}" title="Color (optional)" onchange="fabricColorRows[${i}].color_hex=this.value">
      </div>
      <div><label style="margin:0 0 3px">Color name *</label><input value="${esc(c.color_name || "")}" placeholder="e.g. Navy blue" oninput="fabricColorRows[${i}].color_name=this.value"></div>
      <div><label style="margin:0 0 3px">Note</label><input value="${esc(c.notes || "")}" oninput="fabricColorRows[${i}].notes=this.value"></div>
      <div>
        <label style="margin:0 0 3px">Photo (optional)</label>
        ${c.existingUrl && !c.newFile ? `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><img src="${esc(c.existingUrl)}" style="width:30px;height:30px;object-fit:cover;border-radius:6px;cursor:zoom-in" onclick="openImageLightbox('${esc(c.existingUrl)}')"><button type="button" class="btn danger small" style="padding:2px 6px" onclick="fabricColorRows[${i}].existingUrl='';renderColorRows()">×</button></div>` : ""}
        <input type="file" accept="image/*" onchange="stageColorImage(${i}, this.files[0])">
      </div>
      <button type="button" class="btn danger small" onclick="removeColorRow(${i})">×</button>
    </div>`).join("") || '<div class="small">No colors added — if the fabric only comes in one color, you can leave this empty.</div>';
}
function addColorRow() {
  fabricColorRows.push({ color_name: "", color_hex: "", notes: "", existingUrl: "", newFile: null });
  renderColorRows();
}
function removeColorRow(i) { fabricColorRows.splice(i, 1); renderColorRows(); }
function stageColorImage(i, file) {
  if (!file) return;
  fabricColorRows[i].newFile = file;
  renderColorRows();
}
function renderFabricExistingImages() {
  const el = $("#ff-existing-imgs");
  if (!el) return;
  const n = fabricExistingOrder.length;
  el.innerHTML = fabricExistingOrder.map((u, i) => `
    <div style="position:relative">
      <img src="${esc(u)}" style="cursor:zoom-in" onclick="openImageLightbox('${esc(u)}')">
      ${i === 0 ? '<span class="badge premium" style="position:absolute;top:4px;left:4px">Main</span>' : ""}
      <button class="btn danger small" style="position:absolute;top:4px;right:4px;padding:2px 7px" onclick="removeFabricImg(${i})">×</button>
      <div style="position:absolute;bottom:4px;left:4px;right:4px;display:flex;gap:4px;justify-content:space-between;background:rgba(4,8,12,.6);border-radius:6px;padding:3px">
        <div style="display:flex;gap:4px">
          <button type="button" class="btn small" style="padding:2px 6px" onclick="moveFabricImg(${i},-1)" ${i === 0 ? "disabled" : ""}>‹</button>
          <button type="button" class="btn small" style="padding:2px 6px" onclick="moveFabricImg(${i},1)" ${i === n - 1 ? "disabled" : ""}>›</button>
        </div>
        ${i !== 0 ? `<button type="button" class="btn small" style="padding:2px 6px" onclick="setFabricImgMain(${i})">★ Main</button>` : ""}
      </div>
    </div>`).join("") || '<div class="small">No photos yet.</div>';
}
function moveFabricImg(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= fabricExistingOrder.length) return;
  [fabricExistingOrder[i], fabricExistingOrder[j]] = [fabricExistingOrder[j], fabricExistingOrder[i]];
  renderFabricExistingImages();
}
function setFabricImgMain(i) {
  const [u] = fabricExistingOrder.splice(i, 1);
  fabricExistingOrder.unshift(u);
  renderFabricExistingImages();
}
function removeFabricImg(i) {
  const [u] = fabricExistingOrder.splice(i, 1);
  pendingFabricRemovals.push(u);
  renderFabricExistingImages();
}
function stageFabricImages(fileList) {
  pendingFabricImages.push(...Array.from(fileList));
  $("#ff-staged-list").innerHTML = pendingFabricImages.map((f, i) =>
    `<span class="filepill">${esc(f.name)}<button onclick="pendingFabricImages.splice(${i},1);stageFabricImages([])">×</button></span>`).join("");
}
async function saveFabric(id) {
  const code = $("#ff-code").value.trim().toUpperCase();
  if (!code) { toast("Code is required", true); return; }
  const btn = $("#ff-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const payload = {
      code,
      name: $("#ff-name").value.trim() || code,
      category: $("#ff-cat").value,
      grade: $("#ff-grade").value,
      specification: $("#ff-spec").value.trim(),
      composition: $("#ff-comp").value.trim(),
      description: $("#ff-desc").value.trim(),
      probable_use: $("#ff-role").value.trim(),
      compression_score: $("#ff-compscore").value ? parseFloat($("#ff-compscore").value) : null,
      technical_analysis: $("#ff-analysis").value.trim(),
      functions: $all("#ff-functions .tag-opt.on").map(t => t.dataset.tag),
      is_new: $("#ff-new").checked,
      is_preferred: $("#ff-preferred").checked,
      needs_review: false,
    };
    let fabricId = id;
    if (id) {
      const { error } = await sb.from("topstone_fabrics").update(payload).eq("id", id);
      if (error) throw error;
    } else {
      const { data, error } = await sb.from("topstone_fabrics").insert(payload).select().single();
      if (error) throw error;
      fabricId = data.id;
    }
    // remove images marked for deletion
    for (const url of pendingFabricRemovals) {
      await sb.from("topstone_fabric_images").delete().eq("fabric_id", fabricId).eq("url", url);
      await removeStorageObject(BUCKET_FABRICS, url);
    }
    // NOTE: sort_order is a plain "integer" column (max ~2.1 billion) — it must stay a small
    // sequential index, NOT a millisecond timestamp (Date.now() overflows it and Postgres
    // rejects the insert with "value out of range for type integer", 22003). The upload path
    // filename can safely use Date.now() for uniqueness since that's just text.
    // persist the (possibly reordered) sort_order of images the user kept
    for (let i = 0; i < fabricExistingOrder.length; i++) {
      const { error: ordErr } = await sb.from("topstone_fabric_images")
        .update({ sort_order: i }).eq("fabric_id", fabricId).eq("url", fabricExistingOrder[i]);
      if (ordErr) throw ordErr;
    }
    // upload new images, continuing the order right after the kept ones
    let sortIndex = fabricExistingOrder.length;
    for (const file of pendingFabricImages) {
      const path = `${code}/${Date.now()}_${slugFile(file.name)}`;
      const url = await uploadFile(BUCKET_FABRICS, path, file);
      const { error: imgErr } = await sb.from("topstone_fabric_images").insert({ fabric_id: fabricId, url, sort_order: sortIndex++ });
      if (imgErr) throw imgErr;
    }
    // colors: clear + reinsert (simple + reliable, same pattern as zones/sizes)
    const validColors = fabricColorRows.filter(c => c.color_name.trim());
    await sb.from("topstone_fabric_colors").delete().eq("fabric_id", fabricId);
    for (let i = 0; i < validColors.length; i++) {
      const c = validColors[i];
      let imageUrl = c.existingUrl || "";
      if (c.newFile) {
        const path = `${code}/colors/${Date.now()}_${slugFile(c.newFile.name)}`;
        imageUrl = await uploadFile(BUCKET_FABRICS, path, c.newFile);
      }
      const { error: colErr } = await sb.from("topstone_fabric_colors").insert({
        fabric_id: fabricId, color_name: c.color_name.trim(), color_hex: c.color_hex || "",
        image_url: imageUrl, notes: (c.notes || "").trim(), sort_order: i,
      });
      if (colErr) throw colErr;
    }
    toast("Fabric saved ✓");
    closeAllModals();
    await loadFabrics();
  } catch (e) {
    toast("Error: " + e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save";
  }
}
async function deleteFabric(id) {
  const f = fabrics.find(x => x.id === id);
  if (!f) return;
  if (!confirm(`Delete fabric ${f.code}? Its photos will also be deleted and it will be unlinked from any products using it.`)) return;
  try {
    for (const url of f.images) await removeStorageObject(BUCKET_FABRICS, url);
    for (const c of f.colors) if (c.image_url) await removeStorageObject(BUCKET_FABRICS, c.image_url);
    const { error } = await sb.from("topstone_fabrics").delete().eq("id", id);
    if (error) throw error;
    toast("Fabric deleted");
    closeAllModals();
    await loadFabrics();
  } catch (e) { toast("Error: " + e.message, true); }
}

// =====================================================================
// PADS — peer catalog to Fabrics; assigned into products by zone (like fabrics),
// not created as products themselves.
// =====================================================================
async function loadPads() {
  const grid = $("#pad-grid");
  if (grid) grid.innerHTML = '<div class="empty">Loading pads…</div>';
  const { data, error } = await sb.from("topstone_pads").select("*").order("code");
  if (error) { toast("Error loading pads: " + error.message, true); return; }
  const { data: idata, error: ierr } = await sb.from("topstone_pad_images").select("*").order("sort_order");
  if (ierr) { toast("Error loading pad photos: " + ierr.message, true); return; }
  const { data: vdata, error: verr } = await sb.from("topstone_pad_variants").select("*").order("sort_order");
  if (verr) { toast("Error loading pad variants: " + verr.message, true); return; }
  const imgMap = {};
  (idata || []).forEach(row => {
    (imgMap[row.pad_id] = imgMap[row.pad_id] || []).push(row.url);
  });
  const varMap = {};
  (vdata || []).forEach(row => {
    (varMap[row.pad_id] = varMap[row.pad_id] || []).push(row);
  });
  pads = (data || []).map(p => ({ ...p, images: imgMap[p.id] || [], variants: varMap[p.id] || [] }));
  renderPads();
}
function padThumb(p) {
  if (p.images && p.images[0]) return p.images[0];
  const withPhoto = (p.variants || []).find(v => v.image_url);
  return withPhoto ? withPhoto.image_url : "";
}
function renderPads() {
  const grid = $("#pad-grid");
  if (!grid) return;
  const q = ($("#pd-search").value || "").toLowerCase();
  const origin = $("#pd-origin") ? $("#pd-origin").value : "";
  let rows = pads.filter(p => !q || (p.code + " " + p.name + " " + p.brand).toLowerCase().includes(q));
  if (origin) rows = rows.filter(p => p.origin === origin);
  if (!rows.length) { grid.innerHTML = '<div class="empty">No pads yet. Create the first one with "+ Add Pad".</div>'; return; }
  grid.innerHTML = rows.map(p => {
    const thumb = padThumb(p);
    const genders = (p.variants || []).length ? (p.variants || []).map(v => v.gender).filter(Boolean) : (p.pad_gender ? [p.pad_gender] : []);
    return `
    <div class="card">
      <div class="thumb" onclick="${thumb ? `openImageLightbox('${esc(thumb)}')` : `openPadDetail('${p.id}')`}">${thumb ? `<img loading="lazy" src="${esc(thumb)}">` : '<div class="noimg">No image</div>'}</div>
      <div class="body" onclick="openPadDetail('${p.id}')">
        <div class="code">${esc(p.code)}</div>
        <div class="name">${esc(p.name || "—")}</div>
        <div class="row-meta">
          ${p.brand ? `<span class="badge mid">${esc(p.brand)}</span>` : ""}
          ${p.origin ? `<span class="badge mid">${esc(p.origin)}</span>` : ""}
          ${genders.map(g => `<span class="badge mid">${esc(g)}</span>`).join("")}
        </div>
        <div class="small">${(p.pad_usage || []).length ? esc(p.pad_usage.join(", ")) : "—"}${p.pad_thickness_mm != null ? " · " + esc(String(p.pad_thickness_mm)) + " mm" : ""}</div>
      </div>
    </div>`;
  }).join("");
}
let padVariantRows = []; // [{gender, supplier_code, thickness_mm, size_text, notes, existingUrl, newFile}]
function openPadForm(id) {
  const p = id ? pads.find(x => x.id === id) : null;
  padVariantRows = p ? p.variants.map(v => ({
    gender: v.gender || "", supplier_code: v.supplier_code || "", thickness_mm: v.thickness_mm ?? "",
    size_text: v.size_text || "", notes: v.notes || "", existingUrl: v.image_url || "", newFile: null,
  })) : [];
  $("#modal-pad-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${p ? "Edit Pad" : "Add Pad"}</h2>
    <div class="formgrid">
      <div><label>Name</label><input id="pd-name" value="${p ? esc(p.name) : ""}" placeholder="e.g. Ronde HP"></div>
      <div><label>Brand</label><input id="pd-brand" value="${p ? esc(p.brand) : "Elastic Interface"}"></div>
      <div><label>Origin</label>
        <select id="pd-origin-field">
          <option value="">— not specified —</option>
          <option value="Domestic" ${p?.origin === "Domestic" ? "selected" : ""}>Domestic</option>
          <option value="Italian" ${p?.origin === "Italian" ? "selected" : ""}>Italian</option>
        </select>
      </div>
      <div><label>Supplier code (if it doesn't vary by gender)</label><input id="pd-supplier-code" value="${p ? esc(p.supplier_code || "") : ""}" placeholder="e.g. KD0015"></div>
      <div><label>Gender (if the pad has no gender variants)</label>
        <select id="pd-gender">
          <option value="">— not specified —</option>
          ${PAD_GENDER_OPTIONS.map(g => `<option value="${esc(g)}" ${p?.pad_gender === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div><label>Foam density</label>
        <select id="pd-density">
          <option value="">— not specified —</option>
          ${PAD_DENSITY_OPTIONS.map(g => `<option value="${esc(g)}" ${p?.pad_density === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div><label>Foam technology</label>
        <select id="pd-foam">
          <option value="">— not specified —</option>
          ${PAD_FOAM_OPTIONS.map(g => `<option value="${esc(g)}" ${p?.pad_foam_tech === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div><label>Topsheet</label>
        <select id="pd-topsheet">
          <option value="">— not specified —</option>
          ${PAD_TOPSHEET_OPTIONS.map(g => `<option value="${esc(g)}" ${p?.pad_topsheet === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>Recommended use</label>
        <div class="hint" style="margin:0 0 6px">You can select more than one — e.g. a crossover pad suited for road, gravel and MTB at once.</div>
        <div class="tag-picker" id="pd-usage">
          ${PAD_USAGE_OPTIONS.map(tag => {
            const on = p && (p.pad_usage || []).includes(tag);
            return `<span class="tag-opt ${on ? "on" : ""}" data-tag="${esc(tag)}" onclick="this.classList.toggle('on')">${esc(tag)}</span>`;
          }).join("")}
        </div>
      </div>
      <div><label>Thickness (mm) — if it doesn't vary by gender</label><input type="number" id="pd-thickness" min="0" step="0.5" value="${p?.pad_thickness_mm ?? ""}" placeholder="e.g. 8"></div>
      <div><label>Recommended hours of use</label>
        <select id="pd-hours">
          <option value="">— not specified —</option>
          ${PAD_HOURS_OPTIONS.map(g => `<option value="${esc(g)}" ${p?.pad_hours === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div><label>Attachment method</label>
        <select id="pd-attachment">
          <option value="">— not specified —</option>
          ${PAD_ATTACHMENT_OPTIONS.map(g => `<option value="${esc(g)}" ${p?.pad_attachment === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>Treatments</label>
        <div class="tag-picker" id="pd-treatments">
          ${PAD_TREATMENT_OPTIONS.map(tag => {
            const on = p && (p.pad_treatments || []).includes(tag);
            return `<span class="tag-opt ${on ? "on" : ""}" data-tag="${esc(tag)}" onclick="this.classList.toggle('on')">${esc(tag)}</span>`;
          }).join("")}
        </div>
      </div>
      <div class="full"><label>Description</label><textarea id="pd-desc" rows="3">${p ? esc(p.description) : ""}</textarea></div>
      <div class="full">
        <label>Gender variants</label>
        <div class="hint" style="margin:0 0 6px">If this pad comes in a men's and women's version (same model, different supplier code / thickness / size / photo), add them here instead of creating a separate pad for each.</div>
        <div id="pd-variants"></div>
        <button type="button" class="btn small" onclick="addVariantRow()">+ Add Gender Variant</button>
      </div>
    </div>
    <div style="margin-top:18px;display:flex;gap:8px">
      <button class="btn primary" id="pd-save-btn" onclick="savePad('${p ? p.id : ""}')">Save Pad</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>
    ${p ? `<div class="hint" style="margin-top:10px">Code: <b>${esc(p.code)}</b></div>` : `<div class="hint" style="margin-top:10px">The code is generated automatically on save.</div>`}
  `;
  closeAllModals();
  $("#modal-pad-form").classList.add("show");
  renderVariantRows();
}
function renderVariantRows() {
  const el = $("#pd-variants");
  if (!el) return;
  el.innerHTML = padVariantRows.map((v, i) => `
    <div class="color-row">
      <div><label style="margin:0 0 3px">Gender *</label>
        <select onchange="padVariantRows[${i}].gender=this.value">
          <option value="">— choose —</option>
          ${PAD_GENDER_OPTIONS.map(g => `<option value="${esc(g)}" ${v.gender === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div><label style="margin:0 0 3px">Supplier code</label><input value="${esc(v.supplier_code || "")}" placeholder="e.g. KD0015" oninput="padVariantRows[${i}].supplier_code=this.value"></div>
      <div><label style="margin:0 0 3px">Thickness (mm)</label><input type="number" min="0" step="0.5" value="${v.thickness_mm ?? ""}" oninput="padVariantRows[${i}].thickness_mm=this.value"></div>
      <div><label style="margin:0 0 3px">Size</label><input value="${esc(v.size_text || "")}" placeholder="e.g. 388×200 mm" oninput="padVariantRows[${i}].size_text=this.value"></div>
      <div>
        <label style="margin:0 0 3px">Photo (optional)</label>
        ${v.existingUrl && !v.newFile ? `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><img src="${esc(v.existingUrl)}" style="width:30px;height:30px;object-fit:cover;border-radius:6px;cursor:zoom-in" onclick="openImageLightbox('${esc(v.existingUrl)}')"><button type="button" class="btn danger small" style="padding:2px 6px" onclick="padVariantRows[${i}].existingUrl='';renderVariantRows()">×</button></div>` : ""}
        <input type="file" accept="image/*" onchange="stageVariantImage(${i}, this.files[0])">
      </div>
      <button type="button" class="btn danger small" onclick="removeVariantRow(${i})">×</button>
    </div>`).join("") || '<div class="small">No variants added — if this pad isn\'t split by gender, you can leave this empty and use the "Gender" field above.</div>';
}
function addVariantRow() {
  padVariantRows.push({ gender: "", supplier_code: "", thickness_mm: "", size_text: "", notes: "", existingUrl: "", newFile: null });
  renderVariantRows();
}
function removeVariantRow(i) { padVariantRows.splice(i, 1); renderVariantRows(); }
function stageVariantImage(i, file) {
  if (!file) return;
  padVariantRows[i].newFile = file;
  renderVariantRows();
}
async function savePad(id) {
  const btn = $("#pd-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const thickness = $("#pd-thickness").value;
    const payload = {
      name: $("#pd-name").value.trim(),
      brand: $("#pd-brand").value.trim(),
      origin: $("#pd-origin-field").value,
      supplier_code: $("#pd-supplier-code").value.trim(),
      pad_gender: $("#pd-gender").value,
      pad_density: $("#pd-density").value,
      pad_foam_tech: $("#pd-foam").value,
      pad_topsheet: $("#pd-topsheet").value,
      pad_usage: $all("#pd-usage .tag-opt.on").map(t => t.dataset.tag),
      pad_thickness_mm: thickness ? parseFloat(thickness) : null,
      pad_hours: $("#pd-hours").value,
      pad_attachment: $("#pd-attachment").value,
      pad_treatments: $all("#pd-treatments .tag-opt.on").map(t => t.dataset.tag),
      description: $("#pd-desc").value.trim(),
    };
    let padId = id, code = id ? pads.find(x => x.id === id)?.code : null;
    if (id) {
      const { error } = await sb.from("topstone_pads").update(payload).eq("id", id);
      if (error) throw error;
    } else {
      const { data: codeData, error: codeErr } = await sb.rpc("topstone_next_pad_code");
      if (codeErr) throw codeErr;
      code = codeData;
      const { data, error } = await sb.from("topstone_pads").insert({ ...payload, code }).select().single();
      if (error) throw error;
      padId = data.id;
    }
    // gender variants: clear + reinsert (same pattern as fabric colors/zones)
    const validVariants = padVariantRows.filter(v => v.gender);
    await sb.from("topstone_pad_variants").delete().eq("pad_id", padId);
    for (let i = 0; i < validVariants.length; i++) {
      const v = validVariants[i];
      let imageUrl = v.existingUrl || "";
      if (v.newFile) {
        const path = `${code}/variants/${Date.now()}_${slugFile(v.newFile.name)}`;
        imageUrl = await uploadFile(BUCKET_PADS, path, v.newFile);
      }
      const { error: varErr } = await sb.from("topstone_pad_variants").insert({
        pad_id: padId, gender: v.gender, supplier_code: (v.supplier_code || "").trim(),
        thickness_mm: v.thickness_mm ? parseFloat(v.thickness_mm) : null,
        size_text: (v.size_text || "").trim(), notes: (v.notes || "").trim(), sort_order: i,
        image_url: imageUrl,
      });
      if (varErr) throw varErr;
    }
    toast(`Pad ${code} saved ✓`);
    closeAllModals();
    await loadPads();
  } catch (e) {
    toast("Error: " + e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save Pad";
  }
}
function openPadDetail(id) {
  const p = pads.find(x => x.id === id);
  if (!p) return;
  $("#modal-pad-detail-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${esc(p.code)} <span style="color:var(--muted);font-weight:400">— ${esc(p.name || "Pad")}</span></h2>
    <div class="row-meta">
      ${p.brand ? `<span class="badge mid">${esc(p.brand)}</span>` : ""}
      ${p.origin ? `<span class="badge mid">${esc(p.origin)}</span>` : ""}
      ${p.supplier_code ? `<span class="badge mid">Supplier: ${esc(p.supplier_code)}</span>` : ""}
    </div>
    ${(p.images || []).length ? `<div class="gallery">${p.images.map((u, i) => `<img src="${esc(u)}" onclick="openImageLightbox('${esc(u)}', ${jsUrlArray(p.images)}, ${i})">`).join("")}</div>` : ""}
    ${p.description ? `<p class="small">${esc(p.description)}</p>` : ""}
    <div class="table-wrap" style="margin-bottom:10px">
      <table>
        <tbody>
          ${!p.variants.length ? `<tr><td><b>Gender</b></td><td>${esc(p.pad_gender || "—")}</td></tr>` : ""}
          <tr><td><b>Foam density</b></td><td>${esc(p.pad_density || "—")}</td></tr>
          <tr><td><b>Foam technology</b></td><td>${esc(p.pad_foam_tech || "—")}</td></tr>
          <tr><td><b>Topsheet</b></td><td>${esc(p.pad_topsheet || "—")}</td></tr>
          <tr><td><b>Recommended use</b></td><td>${(p.pad_usage || []).length ? p.pad_usage.map(esc).join(", ") : "—"}</td></tr>
          ${!p.variants.length ? `<tr><td><b>Thickness</b></td><td>${p.pad_thickness_mm != null ? esc(String(p.pad_thickness_mm)) + " mm" : "—"}</td></tr>` : ""}
          <tr><td><b>Hours of use</b></td><td>${esc(p.pad_hours || "—")}</td></tr>
          <tr><td><b>Attachment</b></td><td>${esc(p.pad_attachment || "—")}</td></tr>
          <tr><td><b>Treatments</b></td><td>${(p.pad_treatments || []).length ? (p.pad_treatments || []).map(esc).join(", ") : "—"}</td></tr>
        </tbody>
      </table>
    </div>
    ${p.variants.length ? `
    <div style="margin-bottom:10px">
      <div class="small" style="margin-bottom:6px"><b>Gender variants</b></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        ${p.variants.map(v => `
          <div style="border:1px solid var(--border);border-radius:10px;padding:10px;min-width:160px">
            ${v.image_url ? `<img src="${esc(v.image_url)}" style="width:100%;max-width:140px;border-radius:8px;cursor:pointer;margin-bottom:6px" onclick="openImageLightbox('${esc(v.image_url)}')">` : ""}
            <div><b>${esc(v.gender || "—")}</b></div>
            ${v.supplier_code ? `<div class="small">Supplier: ${esc(v.supplier_code)}</div>` : ""}
            ${v.thickness_mm != null ? `<div class="small">${esc(String(v.thickness_mm))} mm</div>` : ""}
            ${v.size_text ? `<div class="small">${esc(v.size_text)}</div>` : ""}
          </div>`).join("")}
      </div>
    </div>` : ""}
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" onclick="closeAllModals();openPadForm('${p.id}')">Edit</button>
      <button class="btn danger" onclick="deletePad('${p.id}')">Delete</button>
    </div>`;
  closeAllModals();
  $("#modal-pad-detail").classList.add("show");
}
async function deletePad(id) {
  const p = pads.find(x => x.id === id);
  if (!p) return;
  if (!confirm(`Delete pad ${p.code}? It will be unlinked from any product zones using it (those zones will be left without an assigned pad).`)) return;
  try {
    for (const url of p.images) await removeStorageObject(BUCKET_PADS, url);
    for (const v of p.variants) if (v.image_url) await removeStorageObject(BUCKET_PADS, v.image_url);
    const { error } = await sb.from("topstone_pads").delete().eq("id", id);
    if (error) throw error;
    toast("Pad deleted");
    closeAllModals();
    await loadPads();
  } catch (e) { toast("Error: " + e.message, true); }
}

// =====================================================================
// EYEWEAR — peer catalog to Pads: model with color/lens variants
// inside, each variant carrying its own cost/SRP price and photo. Used
// internally to build supplier orders (see ORDER BUILDER below).
// =====================================================================
async function loadEyewear() {
  const grid = $("#ey-grid");
  if (grid) grid.innerHTML = '<div class="empty">Loading eyewear…</div>';
  const { data, error } = await sb.from("topstone_eyewear").select("*").order("code");
  if (error) { toast("Error loading eyewear: " + error.message, true); return; }
  const { data: idata, error: ierr } = await sb.from("topstone_eyewear_images").select("*").order("sort_order");
  if (ierr) { toast("Error loading eyewear photos: " + ierr.message, true); return; }
  const { data: vdata, error: verr } = await sb.from("topstone_eyewear_variants").select("*").order("sort_order");
  if (verr) { toast("Error loading eyewear variants: " + verr.message, true); return; }
  const imgMap = {};
  (idata || []).forEach(row => { (imgMap[row.eyewear_id] = imgMap[row.eyewear_id] || []).push(row.url); });
  const varMap = {};
  (vdata || []).forEach(row => { (varMap[row.eyewear_id] = varMap[row.eyewear_id] || []).push(row); });
  eyewear = (data || []).map(e => ({ ...e, images: imgMap[e.id] || [], variants: varMap[e.id] || [] }));
  populateEyewearSeriesFilter();
  renderEyewear();
}
function populateEyewearSeriesFilter() {
  const sel = $("#ey-series");
  if (!sel) return;
  const current = sel.value;
  const series = [...new Set(eyewear.map(e => e.series).filter(Boolean))].sort();
  sel.innerHTML = '<option value="">All series</option>' + series.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join("");
  sel.value = current;
}
function eyewearThumb(e) {
  if (e.images && e.images[0]) return e.images[0];
  const withPhoto = (e.variants || []).find(v => v.image_url);
  return withPhoto ? withPhoto.image_url : "";
}
function renderEyewear() {
  const grid = $("#ey-grid");
  if (!grid) return;
  const q = ($("#ey-search").value || "").toLowerCase();
  const series = $("#ey-series") ? $("#ey-series").value : "";
  let rows = eyewear.filter(e => {
    if (series && e.series !== series) return false;
    if (!q) return true;
    const hay = [e.code, e.name, e.series, e.brand, ...(e.variants || []).map(v => v.variant_code + " " + v.spec_text)].join(" ").toLowerCase();
    return hay.includes(q);
  });
  if (!rows.length) { grid.innerHTML = '<div class="empty">No eyewear yet. Create the first one with "+ Add Model".</div>'; return; }
  grid.innerHTML = rows.map(e => {
    const thumb = eyewearThumb(e);
    const costs = (e.variants || []).map(v => v.cost_price).filter(v => v != null);
    const priceRange = costs.length ? (Math.min(...costs) === Math.max(...costs) ? `$${esc(String(Math.min(...costs)))}` : `$${esc(String(Math.min(...costs)))}–$${esc(String(Math.max(...costs)))}`) : "—";
    return `
    <div class="card">
      <div class="thumb" onclick="${thumb ? `openImageLightbox('${esc(thumb)}')` : `openEyewearDetail('${e.id}')`}">${thumb ? `<img loading="lazy" src="${esc(thumb)}">` : '<div class="noimg">No image</div>'}</div>
      <div class="body" onclick="openEyewearDetail('${e.id}')">
        <div class="code">${esc(e.code)}</div>
        <div class="name">${esc(e.name || "—")}</div>
        <div class="row-meta">
          ${e.series ? `<span class="badge mid">${esc(e.series)}</span>` : ""}
          <span class="badge mid">${(e.variants || []).length} variant${(e.variants || []).length === 1 ? "" : "s"}</span>
        </div>
        <div class="small">Cost: ${priceRange}</div>
      </div>
    </div>`;
  }).join("");
}
let eyVariantRows = []; // [{variant_code, spec_text, cost_price, srp_price, existingUrl, newFile}]
function openEyewearForm(id) {
  const e = id ? eyewear.find(x => x.id === id) : null;
  eyVariantRows = e ? e.variants.map(v => ({
    variant_code: v.variant_code || "", spec_text: v.spec_text || "",
    cost_price: v.cost_price ?? "", srp_price: v.srp_price ?? "",
    existingUrl: v.image_url || "", newFile: null,
  })) : [];
  $("#modal-eyewear-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${e ? "Edit Model" : "Add Model"}</h2>
    <div class="formgrid">
      <div><label>Model</label><input id="ey-name" value="${e ? esc(e.name) : ""}" placeholder="e.g. Lumina"></div>
      <div><label>Series</label><input id="ey-series-field" value="${e ? esc(e.series) : ""}" placeholder="e.g. CYCLING, Running, Youth…" list="ey-series-list">
        <datalist id="ey-series-list">${[...new Set(eyewear.map(x => x.series).filter(Boolean))].map(s => `<option value="${esc(s)}">`).join("")}</datalist>
      </div>
      <div><label>Brand</label><input id="ey-brand" value="${e ? esc(e.brand) : "NSVE"}"></div>
      <div class="full"><label>Description</label><textarea id="ey-desc" rows="2">${e ? esc(e.description) : ""}</textarea></div>
      <div class="full">
        <label>Variants (color / lens)</label>
        <div class="hint" style="margin:0 0 6px">Each colorway of the model with its own supplier code, specification, cost price, SRP and photo.</div>
        <div id="ey-variants"></div>
        <button type="button" class="btn small" onclick="addEyVariantRow()">+ Add Variant</button>
      </div>
    </div>
    <div style="margin-top:18px;display:flex;gap:8px">
      <button class="btn primary" id="ey-save-btn" onclick="saveEyewear('${e ? e.id : ""}')">Save Model</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>
    ${e ? `<div class="hint" style="margin-top:10px">Code: <b>${esc(e.code)}</b></div>` : `<div class="hint" style="margin-top:10px">The code is generated automatically on save.</div>`}
  `;
  closeAllModals();
  $("#modal-eyewear-form").classList.add("show");
  renderEyVariantRows();
}
function renderEyVariantRows() {
  const el = $("#ey-variants");
  if (!el) return;
  el.innerHTML = eyVariantRows.map((v, i) => `
    <div class="color-row" style="grid-template-columns:1.2fr 2fr .8fr .8fr auto auto">
      <div><label style="margin:0 0 3px">Supplier code *</label><input value="${esc(v.variant_code || "")}" placeholder="e.g. XS60011|TT/PK" oninput="eyVariantRows[${i}].variant_code=this.value"></div>
      <div><label style="margin:0 0 3px">Specification</label><input value="${esc(v.spec_text || "")}" placeholder="Frame / lens color, coating…" oninput="eyVariantRows[${i}].spec_text=this.value"></div>
      <div><label style="margin:0 0 3px">Cost price</label><input type="number" min="0" step="0.01" value="${v.cost_price ?? ""}" oninput="eyVariantRows[${i}].cost_price=this.value"></div>
      <div><label style="margin:0 0 3px">SRP</label><input type="number" min="0" step="0.01" value="${v.srp_price ?? ""}" oninput="eyVariantRows[${i}].srp_price=this.value"></div>
      <div>
        <label style="margin:0 0 3px">Photo</label>
        ${v.existingUrl && !v.newFile ? `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><img src="${esc(v.existingUrl)}" style="width:30px;height:30px;object-fit:cover;border-radius:6px;cursor:zoom-in" onclick="openImageLightbox('${esc(v.existingUrl)}')"><button type="button" class="btn danger small" style="padding:2px 6px" onclick="eyVariantRows[${i}].existingUrl='';renderEyVariantRows()">×</button></div>` : ""}
        <input type="file" accept="image/*" onchange="stageEyVariantImage(${i}, this.files[0])">
      </div>
      <button type="button" class="btn danger small" onclick="removeEyVariantRow(${i})">×</button>
    </div>`).join("") || '<div class="small">No variants added — add at least one colorway.</div>';
}
function addEyVariantRow() {
  eyVariantRows.push({ variant_code: "", spec_text: "", cost_price: "", srp_price: "", existingUrl: "", newFile: null });
  renderEyVariantRows();
}
function removeEyVariantRow(i) { eyVariantRows.splice(i, 1); renderEyVariantRows(); }
function stageEyVariantImage(i, file) {
  if (!file) return;
  eyVariantRows[i].newFile = file;
  renderEyVariantRows();
}
async function saveEyewear(id) {
  const btn = $("#ey-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const payload = {
      name: $("#ey-name").value.trim(),
      series: $("#ey-series-field").value.trim(),
      brand: $("#ey-brand").value.trim(),
      description: $("#ey-desc").value.trim(),
    };
    let eyewearId = id, code = id ? eyewear.find(x => x.id === id)?.code : null;
    if (id) {
      const { error } = await sb.from("topstone_eyewear").update(payload).eq("id", id);
      if (error) throw error;
    } else {
      const { data: codeData, error: codeErr } = await sb.rpc("topstone_next_eyewear_code");
      if (codeErr) throw codeErr;
      code = codeData;
      const { data, error } = await sb.from("topstone_eyewear").insert({ ...payload, code }).select().single();
      if (error) throw error;
      eyewearId = data.id;
    }
    // variants: clear + reinsert (same pattern as pad gender variants / fabric colors)
    const validVariants = eyVariantRows.filter(v => v.variant_code.trim());
    await sb.from("topstone_eyewear_variants").delete().eq("eyewear_id", eyewearId);
    for (let i = 0; i < validVariants.length; i++) {
      const v = validVariants[i];
      let imageUrl = v.existingUrl || "";
      if (v.newFile) {
        const path = `${code}/variants/${Date.now()}_${slugFile(v.newFile.name)}`;
        imageUrl = await uploadFile(BUCKET_EYEWEAR, path, v.newFile);
      }
      const { error: varErr } = await sb.from("topstone_eyewear_variants").insert({
        eyewear_id: eyewearId, variant_code: v.variant_code.trim(), spec_text: (v.spec_text || "").trim(),
        cost_price: v.cost_price !== "" ? parseFloat(v.cost_price) : null,
        srp_price: v.srp_price !== "" ? parseFloat(v.srp_price) : null,
        sort_order: i, image_url: imageUrl,
      });
      if (varErr) throw varErr;
    }
    toast(`Model ${code} saved ✓`);
    closeAllModals();
    await loadEyewear();
  } catch (e2) {
    toast("Error: " + e2.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save Model";
  }
}
function openEyewearDetail(id) {
  const e = eyewear.find(x => x.id === id);
  if (!e) return;
  $("#modal-eyewear-detail-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${esc(e.code)} <span style="color:var(--muted);font-weight:400">— ${esc(e.name || "Model")}</span></h2>
    <div class="row-meta">
      ${e.series ? `<span class="badge mid">${esc(e.series)}</span>` : ""}
      ${e.brand ? `<span class="badge mid">${esc(e.brand)}</span>` : ""}
    </div>
    ${(e.images || []).length ? `<div class="gallery">${e.images.map((u, i) => `<img src="${esc(u)}" onclick="openImageLightbox('${esc(u)}', ${jsUrlArray(e.images)}, ${i})">`).join("")}</div>` : ""}
    ${e.description ? `<p class="small">${esc(e.description)}</p>` : ""}
    <div style="margin-bottom:10px">
      <div class="small" style="margin-bottom:6px"><b>Variants (${(e.variants || []).length})</b> · <a href="#" onclick="closeAllModals();openOrderBuilder();return false">🧾 View Full Order</a></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        ${(e.variants || []).map(v => { const it = orderItems[v.id]; return `
          <div style="border:1px solid var(--border);border-radius:10px;padding:10px;min-width:170px">
            ${v.image_url ? `<img src="${esc(v.image_url)}" style="width:100%;max-width:150px;border-radius:8px;cursor:pointer;margin-bottom:6px" onclick="openImageLightbox('${esc(v.image_url)}')">` : ""}
            <div><b>${esc(v.variant_code || "—")}</b></div>
            ${v.spec_text ? `<div class="small">${esc(v.spec_text)}</div>` : ""}
            <div class="small">Cost: ${v.cost_price != null ? "$" + esc(String(v.cost_price)) : "—"} · SRP: ${v.srp_price != null ? "$" + esc(String(v.srp_price)) : "—"}</div>
            <div style="margin-top:8px;display:flex;gap:6px">
              <input type="number" min="0" step="1" placeholder="Qty" value="${it ? it.qty : ""}" style="width:64px" oninput="setOrderItemQty('${v.id}', this.value)">
              <input type="text" placeholder="Note (optional)" value="${it ? esc(it.note || "") : ""}" style="flex:1;min-width:0" oninput="setOrderItemNote('${v.id}', this.value)">
            </div>
            <div class="small" id="oi-status-${v.id}" style="margin-top:4px;color:var(--muted)">${it && it.qty > 0 ? `In order: ${it.qty}` : ""}</div>
          </div>`; }).join("")}
      </div>
    </div>
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" onclick="closeAllModals();openEyewearForm('${e.id}')">Edit</button>
      <button class="btn danger" onclick="deleteEyewear('${e.id}')">Delete</button>
    </div>`;
  closeAllModals();
  $("#modal-eyewear-detail").classList.add("show");
}
async function deleteEyewear(id) {
  const e = eyewear.find(x => x.id === id);
  if (!e) return;
  if (!confirm(`Delete model ${e.code}? All its variants and photos will be deleted.`)) return;
  try {
    for (const url of e.images) await removeStorageObject(BUCKET_EYEWEAR, url);
    for (const v of e.variants) if (v.image_url) await removeStorageObject(BUCKET_EYEWEAR, v.image_url);
    const { error } = await sb.from("topstone_eyewear").delete().eq("id", id);
    if (error) throw error;
    toast("Model deleted");
    closeAllModals();
    await loadEyewear();
  } catch (err) { toast("Error: " + err.message, true); }
}

// =====================================================================
// COMPANY PROFILE — editable header used on order XLS exports
// =====================================================================
async function loadCompanyProfile() {
  const { data, error } = await sb.from("topstone_company_profile").select("*").eq("id", "default").maybeSingle();
  if (error) { toast("Error loading company info: " + error.message, true); return; }
  companyProfile = data || { id: "default", company_name: "", tax_id: "", address: "", phone: "", email: "", contact_name: "", notes: "" };
}
function openCompanyProfileForm() {
  const c = companyProfile || {};
  $("#modal-company-profile-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>Company Info</h2>
    <div class="hint" style="margin-bottom:10px">This header is used when generating the order XLS.</div>
    <div class="formgrid">
      <div class="full"><label>Company name</label><input id="cp-name" value="${esc(c.company_name || "")}"></div>
      <div><label>RFC / Tax ID</label><input id="cp-tax" value="${esc(c.tax_id || "")}"></div>
      <div><label>Phone</label><input id="cp-phone" value="${esc(c.phone || "")}"></div>
      <div class="full"><label>Address</label><input id="cp-address" value="${esc(c.address || "")}"></div>
      <div><label>Email</label><input id="cp-email" value="${esc(c.email || "")}"></div>
      <div><label>Contact person</label><input id="cp-contact" value="${esc(c.contact_name || "")}"></div>
      <div class="full"><label>Notes</label><textarea id="cp-notes" rows="2">${esc(c.notes || "")}</textarea></div>
    </div>
    <div style="margin-top:18px;display:flex;gap:8px">
      <button class="btn primary" id="cp-save-btn" onclick="saveCompanyProfile()">Save</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>`;
  closeAllModals();
  $("#modal-company-profile").classList.add("show");
}
async function saveCompanyProfile() {
  const btn = $("#cp-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const payload = {
      id: "default",
      company_name: $("#cp-name").value.trim(),
      tax_id: $("#cp-tax").value.trim(),
      address: $("#cp-address").value.trim(),
      phone: $("#cp-phone").value.trim(),
      email: $("#cp-email").value.trim(),
      contact_name: $("#cp-contact").value.trim(),
      notes: $("#cp-notes").value.trim(),
    };
    const { error } = await sb.from("topstone_company_profile").upsert(payload);
    if (error) throw error;
    companyProfile = payload;
    toast("Company info saved ✓");
    closeAllModals();
  } catch (e) {
    toast("Error: " + e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save";
  }
}

// =====================================================================
// ORDER BUILDER — one continuous, searchable list of every model/variant,
// each row with its own qty + note inputs wired directly to the cart
// (orderItems) — editing a row updates the cart instantly, no separate
// add dialog or screen to leave and come back to. The same qty/note
// inputs also appear inline on each variant inside the eyewear detail view
// (openEyewearDetail), sharing the same setOrderItemQty/setOrderItemNote
// functions, so adding from there updates the same cart live. Export the
// cart (rows with qty > 0) as a supplier-order XLS.
// =====================================================================
let orderItems = {}; // variant_id -> { qty, note }

function variantById(variantId) {
  for (const e of eyewear) {
    const v = (e.variants || []).find(x => x.id === variantId);
    if (v) return { ...v, _model: e };
  }
  return null;
}

function openOrderBuilder() {
  $("#modal-order-builder-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>Generate Order</h2>
    <div class="hint" style="margin-bottom:10px">Enter a quantity (and an optional note) next to each model/variant — it's added to the order instantly. The header uses the <a href="#" onclick="closeAllModals();openCompanyProfileForm();return false">company info</a>.</div>
    <div class="formgrid" style="margin-bottom:10px">
      <div><label>Order date</label><input type="date" id="ob-date" value="${new Date().toISOString().slice(0, 10)}"></div>
    </div>
    <input id="ob-search" placeholder="Search code, model, variant…" style="margin-bottom:10px" oninput="renderOrderList()">
    <div id="ob-list" style="display:flex;flex-direction:column;gap:8px;max-height:430px;overflow:auto;margin-bottom:10px"></div>
    <div style="display:flex;justify-content:flex-end;margin:10px 0;font-size:16px"><b>Total: <span id="ob-total">$0.00</span></b></div>
    <div style="display:flex;gap:8px">
      <button class="btn primary" onclick="exportOrderXLS()">⬇ Download XLS</button>
      <button class="btn" onclick="closeAllModals()">Close</button>
    </div>`;
  closeAllModals();
  $("#modal-order-builder").classList.add("show");
  renderOrderList();
}
function renderOrderList() {
  const list = $("#ob-list");
  if (!list) return;
  const q = ($("#ob-search") ? $("#ob-search").value : "").toLowerCase().trim();
  const rows = [];
  eyewear.forEach(e => {
    (e.variants || []).forEach(v => {
      const it = orderItems[v.id];
      const qty = it ? it.qty : 0;
      const note = it ? (it.note || "") : "";
      if (q) {
        const hay = `${e.code || ""} ${e.name || ""} ${e.series || ""} ${v.variant_code || ""} ${v.spec_text || ""}`.toLowerCase();
        if (!hay.includes(q)) return;
      } else if (qty <= 0) {
        return; // no active search: only show what's already in the order
      }
      rows.push(`
        <div style="display:flex;align-items:center;gap:10px;border:1px solid var(--border);border-radius:10px;padding:8px 10px;flex-wrap:wrap">
          ${v.image_url ? `<img src="${esc(v.image_url)}" style="width:40px;height:40px;object-fit:cover;border-radius:6px;flex:none;cursor:pointer" onclick="openImageLightbox('${esc(v.image_url)}')">` : `<div style="width:40px;height:40px;border-radius:6px;background:var(--bg2);flex:none"></div>`}
          <div style="flex:1;min-width:160px">
            <div><b>${esc(e.name || "—")}</b> <span class="small" style="color:var(--muted)">${esc(v.variant_code || "")}</span></div>
            <div class="small" style="color:var(--muted)">${esc(e.series || "")}${v.spec_text ? " · " + esc(v.spec_text) : ""}</div>
          </div>
          <div class="small" style="width:56px;flex:none">${v.cost_price != null ? "$" + esc(String(v.cost_price)) : "—"}</div>
          <input type="number" min="0" step="1" placeholder="Qty" value="${qty || ""}" style="width:64px;flex:none" oninput="setOrderItemQty('${v.id}', this.value)">
          <input type="text" placeholder="Note" value="${esc(note)}" style="width:150px;flex:none" oninput="setOrderItemNote('${v.id}', this.value)">
          <div class="small ob-subtotal" data-variant="${v.id}" style="width:66px;flex:none;text-align:right">${money(qty * (v.cost_price || 0))}</div>
          <button class="btn small" style="flex:none" onclick="clearOrderItem('${v.id}')" title="Remove from order">✕</button>
        </div>`);
    });
  });
  list.innerHTML = rows.join("") || (q
    ? '<div class="empty">No results.</div>'
    : '<div class="empty">You haven\'t added any models yet. Use the search box to find one and set a quantity.</div>');
  updateOrderTotal();
}
function money(n) { return "$" + (Math.round(n * 100) / 100).toFixed(2); }
function updateOrderTotal() {
  let total = 0;
  Object.keys(orderItems).forEach(id => {
    const v = variantById(id);
    if (v) total += (orderItems[id].qty || 0) * (v.cost_price || 0);
  });
  const el = $("#ob-total");
  if (el) el.textContent = money(total);
}
function setOrderItemQty(variantId, val) {
  const qty = parseInt(val, 10) || 0;
  if (!orderItems[variantId]) orderItems[variantId] = { qty: 0, note: "" };
  orderItems[variantId].qty = qty;
  if (qty <= 0 && !orderItems[variantId].note) delete orderItems[variantId];
  refreshOrderUI(variantId);
}
function setOrderItemNote(variantId, val) {
  const note = val || "";
  if (!orderItems[variantId]) orderItems[variantId] = { qty: 0, note: "" };
  orderItems[variantId].note = note;
  if ((orderItems[variantId].qty || 0) <= 0 && !note) delete orderItems[variantId];
  refreshOrderUI(variantId);
}
function clearOrderItem(variantId) {
  delete orderItems[variantId];
  if ($("#ob-list")) renderOrderList(); else refreshOrderUI(variantId);
}
function refreshOrderUI(variantId) {
  const v = variantById(variantId);
  const it = orderItems[variantId];
  const qty = it ? (it.qty || 0) : 0;
  const cell = document.querySelector(`.ob-subtotal[data-variant="${variantId}"]`);
  if (cell && v) cell.textContent = money(qty * (v.cost_price || 0));
  const status = document.getElementById(`oi-status-${variantId}`);
  if (status) status.textContent = qty > 0 ? `In order: ${qty}` : "";
  updateOrderTotal();
}

function exportOrderXLS() {
  const items = [];
  Object.keys(orderItems).forEach(id => {
    const v = variantById(id);
    if (!v) return;
    const it = orderItems[id];
    if ((it.qty || 0) > 0) items.push({ series: v._model.series, model: v._model.name, code: v.variant_code, spec: v.spec_text, cost: v.cost_price || 0, qty: it.qty, note: it.note || "", subtotal: it.qty * (v.cost_price || 0) });
  });
  if (!items.length) { toast("Add at least one model to the order", true); return; }
  const c = companyProfile || {};
  const dateVal = $("#ob-date") ? $("#ob-date").value : new Date().toISOString().slice(0, 10);
  const aoa = [];
  aoa.push([c.company_name || "(no company name — set it up in 'Company Info')"]);
  if (c.tax_id) aoa.push(["RFC / Tax ID:", c.tax_id]);
  if (c.address) aoa.push(["Address:", c.address]);
  if (c.phone) aoa.push(["Phone:", c.phone]);
  if (c.email) aoa.push(["Email:", c.email]);
  if (c.contact_name) aoa.push(["Contact:", c.contact_name]);
  aoa.push(["Order date:", dateVal]);
  aoa.push([]);
  aoa.push(["Series", "Model", "Variant Code", "Specification", "Cost Price", "Quantity", "Note", "Subtotal"]);
  items.forEach(it => aoa.push([it.series, it.model, it.code, it.spec, it.cost, it.qty, it.note, it.subtotal]));
  aoa.push([]);
  const grandTotal = items.reduce((s, it) => s + it.subtotal, 0);
  const totalUnits = items.reduce((s, it) => s + it.qty, 0);
  aoa.push(["", "", "", "", "Total units:", totalUnits, "", ""]);
  aoa.push(["", "", "", "", "TOTAL:", "", "", grandTotal]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 14 }, { wch: 16 }, { wch: 20 }, { wch: 40 }, { wch: 12 }, { wch: 10 }, { wch: 24 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Order");
  XLSX.writeFile(wb, `eyewear_order_${dateVal}.xlsx`);
  toast("XLS generated ✓");
}

// =====================================================================
// CLIENTS
// =====================================================================
async function loadClients() {
  const { data, error } = await sb.from("topstone_clients").select("*").order("name");
  if (error) { toast("Error loading clients: " + error.message, true); return; }
  clients = data || [];
  renderClientSelect();
  renderClients();
}
function renderClientSelect() {
  const sel = $("#p-client");
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">All clients</option>' + clients.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  sel.value = current;
}
function renderClients() {
  const q = ($("#c-search").value || "").toLowerCase();
  let rows = clients.filter(c => !q || (c.name + " " + c.email + " " + c.code).toLowerCase().includes(q));
  const body = $("#client-rows");
  if (!rows.length) { body.innerHTML = '<tr><td colspan="7" class="empty">No clients yet.</td></tr>'; return; }
  body.innerHTML = rows.map(c => {
    const n = products.filter(p => p.client_id === c.id).length;
    return `<tr>
      <td>${esc(c.code || "—")}</td>
      <td><b>${esc(c.name)}</b></td>
      <td>${esc(c.contact_name || "—")}</td>
      <td>${esc(c.email || "—")}</td>
      <td>${esc(c.phone || "—")}</td>
      <td>${n}</td>
      <td style="display:flex;gap:6px">
        <button class="btn small" onclick="openClientForm('${c.id}')">Edit</button>
        <button class="btn danger small" onclick="deleteClient('${c.id}')">Delete</button>
      </td>
    </tr>`;
  }).join("");
}
function openClientForm(id) {
  const c = id ? clients.find(x => x.id === id) : null;
  $("#modal-client-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${c ? "Edit Client" : "Add Client"}</h2>
    <label>Name *</label><input id="cf-name" value="${c ? esc(c.name) : ""}">
    <label>Contact</label><input id="cf-contact" value="${c ? esc(c.contact_name) : ""}">
    <label>Email</label><input id="cf-email" value="${c ? esc(c.email) : ""}">
    <label>Phone</label><input id="cf-phone" value="${c ? esc(c.phone) : ""}">
    <label>Notes</label><textarea id="cf-notes" rows="3">${c ? esc(c.notes) : ""}</textarea>
    <div style="margin-top:16px;display:flex;gap:8px">
      <button class="btn primary" id="cf-save-btn" onclick="saveClient('${c ? c.id : ""}')">Save</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>`;
  closeAllModals();
  $("#modal-client-form").classList.add("show");
}
async function saveClient(id) {
  const name = $("#cf-name").value.trim();
  if (!name) { toast("Name is required", true); return; }
  const btn = $("#cf-save-btn"); btn.disabled = true;
  try {
    const payload = {
      name,
      contact_name: $("#cf-contact").value.trim(),
      email: $("#cf-email").value.trim(),
      phone: $("#cf-phone").value.trim(),
      notes: $("#cf-notes").value.trim(),
    };
    let newClientId = null;
    if (id) {
      const { error } = await sb.from("topstone_clients").update(payload).eq("id", id);
      if (error) throw error;
    } else {
      const { data: codeData, error: codeErr } = await sb.rpc("topstone_next_client_code");
      if (codeErr) throw codeErr;
      payload.code = codeData;
      const { data, error } = await sb.from("topstone_clients").insert(payload).select().single();
      if (error) throw error;
      newClientId = data.id;
    }
    window.__lastCreatedClientId = newClientId;
    toast("Client saved ✓");
    closeAllModals();
    await loadClients();
  } catch (e) { toast("Error: " + e.message, true); }
  finally { btn.disabled = false; }
}
async function deleteClient(id) {
  const c = clients.find(x => x.id === id);
  if (!c) return;
  if (!confirm(`Delete client ${c.name}? Linked products will be left without an assigned client.`)) return;
  const { error } = await sb.from("topstone_clients").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  toast("Client deleted");
  await loadClients();
  await loadProducts();
}

// =====================================================================
// DESIGN STAGES (editable master list) — tracks the design process only
// (prototype -> ready for factory -> assembly -> approved, etc.), never
// to be confused with PRODUCTION STAGES below (which track an order).
// =====================================================================
let designStages = []; // [{id, name, is_final, sort_order}]

async function loadDesignStages() {
  const { data, error } = await sb.from("topstone_design_stages").select("*").order("sort_order");
  if (error) { toast("Error loading design stages: " + error.message, true); return; }
  designStages = data || [];
}
function openDesignStageManager() {
  renderDesignStageManager();
  closeAllModals();
  $("#modal-stage-manager").classList.add("show");
}
function closeStageManager() {
  closeAllModals();
  const sel = $("#pf-stage");
  if (sel) {
    const cur = sel.value;
    sel.innerHTML = '<option value="">— none —</option>' + designStages.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    sel.value = cur;
  }
}
function renderDesignStageManager() {
  $("#modal-stage-manager-body").innerHTML = `
    <button class="close" onclick="closeStageManager()">×</button>
    <h2>Design Stages</h2>
    <div class="hint" style="margin:0 0 10px">Add, rename or delete the stages a product template goes through while it's being designed. Mark one as "Final" to flag it as approved and ready to be added to an order.</div>
    <div id="stage-manager-rows">
      ${designStages.map(s => `
        <div class="filepill" style="display:flex;gap:6px;align-items:center;width:100%;margin:0 0 6px 0;padding:6px 8px">
          <input value="${esc(s.name)}" style="flex:1" id="stage-name-${s.id}">
          <label style="display:flex;align-items:center;gap:4px;font-size:11px;color:var(--muted);margin:0;white-space:nowrap"><input type="checkbox" style="width:auto" id="stage-final-${s.id}" ${s.is_final ? "checked" : ""}> Final</label>
          <button class="btn small" onclick="saveDesignStage('${s.id}')">Save</button>
          <button class="btn danger small" onclick="deleteDesignStage('${s.id}','${esc(s.name).replace(/'/g, "\\'")}')">×</button>
        </div>`).join("") || '<div class="small">No stages yet.</div>'}
    </div>
    <div style="display:flex;gap:6px;margin-top:12px">
      <input id="stage-new-name" placeholder="New stage (e.g. Sampling)" style="flex:1" onkeydown="if(event.key==='Enter')addDesignStage()">
      <button class="btn primary small" onclick="addDesignStage()">+ Add</button>
    </div>
    <div style="margin-top:16px"><button class="btn" onclick="closeStageManager()">Close</button></div>
  `;
}
async function addDesignStage() {
  const input = $("#stage-new-name");
  const name = input.value.trim();
  if (!name) return;
  const nextOrder = designStages.length ? Math.max(...designStages.map(s => s.sort_order)) + 1 : 0;
  const { error } = await sb.from("topstone_design_stages").insert({ name, sort_order: nextOrder });
  if (error) { toast(error.code === "23505" ? "That stage already exists" : "Error: " + error.message, true); return; }
  await loadDesignStages();
  renderDesignStageManager();
  toast(`"${name}" added ✓`);
}
async function saveDesignStage(id) {
  const name = $("#stage-name-" + id).value.trim();
  const isFinal = $("#stage-final-" + id).checked;
  if (!name) return;
  const { error } = await sb.from("topstone_design_stages").update({ name, is_final: isFinal }).eq("id", id);
  if (error) { toast(error.code === "23505" ? "A stage with that name already exists" : "Error: " + error.message, true); return; }
  await loadDesignStages();
  await loadProducts();
  renderDesignStageManager();
  toast("Saved ✓");
}
async function deleteDesignStage(id, name) {
  if (!confirm(`Delete stage "${name}"? Products using it will be left without a design stage.`)) return;
  const { error } = await sb.from("topstone_design_stages").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  await loadDesignStages();
  await loadProducts();
  renderDesignStageManager();
  toast(`"${name}" deleted ✓`);
}

// =====================================================================
// PRODUCTION STAGES (editable master list) — tracks an ORDER once an
// approved product is sent to production. Separate from design stages.
// =====================================================================
let productionStages = []; // [{id, name, sort_order}]

async function loadProductionStages() {
  const { data, error } = await sb.from("topstone_production_stages").select("*").order("sort_order");
  if (error) { toast("Error loading production stages: " + error.message, true); return; }
  productionStages = data || [];
}
function openProductionStageManager() {
  renderProductionStageManager();
  closeAllModals();
  $("#modal-prod-stage-manager").classList.add("show");
}
function closeProdStageManager() {
  closeAllModals();
  const sel = $("#of-stage");
  if (sel) {
    const cur = sel.value;
    sel.innerHTML = '<option value="">— none —</option>' + productionStages.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join("");
    sel.value = cur;
  }
}
function renderProductionStageManager() {
  $("#modal-prod-stage-manager-body").innerHTML = `
    <button class="close" onclick="closeProdStageManager()">×</button>
    <h2>Production Stages</h2>
    <div class="hint" style="margin:0 0 10px">Add, rename or delete the stages an order goes through once it's sent to production.</div>
    <div id="prod-stage-manager-rows">
      ${productionStages.map(s => `
        <div class="filepill" style="display:flex;gap:6px;align-items:center;width:100%;margin:0 0 6px 0;padding:6px 8px">
          <input value="${esc(s.name)}" style="flex:1" id="pstage-name-${s.id}">
          <button class="btn small" onclick="saveProductionStage('${s.id}')">Save</button>
          <button class="btn danger small" onclick="deleteProductionStage('${s.id}','${esc(s.name).replace(/'/g, "\\'")}')">×</button>
        </div>`).join("") || '<div class="small">No stages yet.</div>'}
    </div>
    <div style="display:flex;gap:6px;margin-top:12px">
      <input id="pstage-new-name" placeholder="New stage (e.g. Cutting)" style="flex:1" onkeydown="if(event.key==='Enter')addProductionStage()">
      <button class="btn primary small" onclick="addProductionStage()">+ Add</button>
    </div>
    <div style="margin-top:16px"><button class="btn" onclick="closeProdStageManager()">Close</button></div>
  `;
}
async function addProductionStage() {
  const input = $("#pstage-new-name");
  const name = input.value.trim();
  if (!name) return;
  const nextOrder = productionStages.length ? Math.max(...productionStages.map(s => s.sort_order)) + 1 : 0;
  const { error } = await sb.from("topstone_production_stages").insert({ name, sort_order: nextOrder });
  if (error) { toast(error.code === "23505" ? "That stage already exists" : "Error: " + error.message, true); return; }
  await loadProductionStages();
  renderProductionStageManager();
  toast(`"${name}" added ✓`);
}
async function saveProductionStage(id) {
  const name = $("#pstage-name-" + id).value.trim();
  if (!name) return;
  const { error } = await sb.from("topstone_production_stages").update({ name }).eq("id", id);
  if (error) { toast(error.code === "23505" ? "A stage with that name already exists" : "Error: " + error.message, true); return; }
  await loadProductionStages();
  await loadOrders();
  renderProductionStageManager();
  toast("Saved ✓");
}
async function deleteProductionStage(id, name) {
  if (!confirm(`Delete stage "${name}"? Orders using it will be left without a production stage.`)) return;
  const { error } = await sb.from("topstone_production_stages").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  await loadProductionStages();
  await loadOrders();
  renderProductionStageManager();
  toast(`"${name}" deleted ✓`);
}

// =====================================================================
// TEMPLATES — factory pattern files (PSD), identified by the factory's own
// code, with a preview photo. A template is the blank base pattern (no
// logos — it's just the garment cut/pattern as the factory supplies it).
// To make a variation (e.g. the same pattern 3cm shorter in the leg),
// duplicate an existing template: this creates a brand-new, fully
// independent template row (its own factory code and name, e.g.
// TBD011-01 "Black Bib 3cm Short"), pre-filled with the same photo/PSD
// so you only need to swap in the modified PSD. parent_template_id just
// remembers which template it was duplicated from (an informational
// "Based on" note) — it is NOT a nested hierarchy, and deleting the
// original does not touch its duplicates (ON DELETE SET NULL). A Product
// (garment design, below) is assigned a template so whoever is designing
// it can open the linked PSD and add the actual sponsor/logo artwork.
// =====================================================================
let templateDupSourceId = null;
let templatePhotoFile = null, templatePhotoExisting = "", templatePhotoRemoved = false;
let templatePsdFile = null, templatePsdExisting = "", templatePsdFileNameExisting = "", templatePsdRemoved = false;

async function loadTemplates() {
  const grid = $("#template-grid");
  if (grid) grid.innerHTML = '<div class="empty">Loading templates…</div>';
  const { data, error } = await sb.from("topstone_templates").select("*").order("factory_code");
  if (error) { toast("Error loading templates: " + error.message, true); return; }
  templates = data || [];
  renderTemplateTypeSelect();
  renderTemplates();
}
function renderTemplateTypeSelect() {
  const sel = $("#tp-type");
  if (sel && sel.options.length <= 1) {
    sel.innerHTML = '<option value="">All types</option>' + PRODUCT_TYPES.map(t => `<option value="${t.value}">${t.label}</option>`).join("");
  }
}
function templateOptionLabel(t) {
  return t.factory_code + (t.name ? " — " + t.name : "");
}
function renderTemplates() {
  const q = ($("#tp-search").value || "").toLowerCase();
  const type = $("#tp-type").value;
  const grid = $("#template-grid");
  if (!grid) return;
  let rows = templates.filter(t => {
    if (type && t.garment_type !== type) return false;
    if (q && !(t.factory_code + " " + (t.name || "")).toLowerCase().includes(q)) return false;
    return true;
  });
  if (!rows.length) { grid.innerHTML = '<div class="empty">No templates yet. Add the first one with "+ Add Template".</div>'; return; }
  const typeLabel = v => (PRODUCT_TYPES.find(x => x.value === v) || {}).label || v || "—";
  grid.innerHTML = rows.map(t => {
    const basedOn = t.parent_template_id ? templates.find(x => x.id === t.parent_template_id) : null;
    return `
    <div class="card">
      <div class="thumb" onclick="${t.photo_url ? `openImageLightbox('${esc(t.photo_url)}')` : `openTemplateDetail('${t.id}')`}">${t.photo_url ? `<img loading="lazy" src="${esc(t.photo_url)}">` : '<div class="noimg">No photo</div>'}</div>
      <div class="body" onclick="openTemplateDetail('${t.id}')">
        <div class="code">${esc(t.factory_code)}</div>
        <div class="name">${esc(t.name || "—")}</div>
        <div class="row-meta">
          <span class="badge mid">${esc(typeLabel(t.garment_type))}</span>
          ${t.psd_url ? '<span class="badge premium">PSD ✓</span>' : '<span class="badge review">No PSD</span>'}
          ${basedOn ? `<span class="badge cat-others">Based on ${esc(basedOn.factory_code)}</span>` : ""}
        </div>
      </div>
    </div>`;
  }).join("");
}
function openTemplateForm(id, duplicateSourceId) {
  const t = id ? templates.find(x => x.id === id) : null;
  const dupSource = duplicateSourceId ? templates.find(x => x.id === duplicateSourceId) : null;
  templateDupSourceId = duplicateSourceId || null;
  templatePhotoFile = null;
  templatePhotoExisting = t ? (t.photo_url || "") : (dupSource ? (dupSource.photo_url || "") : "");
  templatePhotoRemoved = false;
  templatePsdFile = null;
  templatePsdExisting = t ? (t.psd_url || "") : (dupSource ? (dupSource.psd_url || "") : "");
  templatePsdFileNameExisting = t ? (t.psd_file_name || "") : (dupSource ? (dupSource.psd_file_name || "") : "");
  templatePsdRemoved = false;
  $("#modal-template-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${t ? "Edit Template" : (dupSource ? "Duplicate Template" : "Add Template")}</h2>
    ${dupSource ? `<div class="hint" style="margin:0 0 10px">Duplicating <b>${esc(dupSource.factory_code)}</b> — ${esc(dupSource.name || "")} as a brand-new, independent template. Pre-filled with the same preview photo and PSD — give it its own factory code and name (e.g. ${esc(dupSource.factory_code)}-01), then upload the modified PSD once it's ready.</div>` : '<div class="hint" style="margin:0 0 10px">This is the blank base pattern as supplied by the factory — do not add logos here; logos go on the Product once a template is assigned.</div>'}
    <div class="formgrid">
      <div><label>Factory code *</label><input id="tp-code" value="${t ? esc(t.factory_code) : ""}" placeholder="e.g. TBD011${dupSource ? "-01" : ""}"></div>
      <div><label>Garment type</label>
        <select id="tp-garment-type">
          <option value="">— not specified —</option>
          ${PRODUCT_TYPES.map(pt => `<option value="${pt.value}" ${(t ? t.garment_type === pt.value : (dupSource && dupSource.garment_type === pt.value)) ? "selected" : ""}>${pt.label}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>Name</label><input id="tp-name" value="${t ? esc(t.name) : (dupSource ? esc((dupSource.name || "") + " (copy)") : "")}" placeholder="e.g. Cycling Bib Shorts"></div>
      <div class="full"><label>Description</label><textarea id="tp-desc" rows="2">${t ? esc(t.description) : (dupSource ? esc(dupSource.description || "") : "")}</textarea></div>
      <div>
        <label>Preview photo</label>
        <div id="tp-photo-preview"></div>
        <input type="file" accept="image/*" onchange="stageTemplatePhoto(this.files[0])">
      </div>
      <div>
        <label>PSD file</label>
        <div id="tp-psd-preview"></div>
        <input type="file" accept=".psd,image/vnd.adobe.photoshop" onchange="stageTemplatePsd(this.files[0])">
      </div>
    </div>
    <div style="margin-top:18px;display:flex;gap:8px">
      <button class="btn primary" id="tp-save-btn" onclick="saveTemplate('${t ? t.id : ""}')">${dupSource ? "Save Duplicate" : "Save Template"}</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>
  `;
  closeAllModals();
  $("#modal-template-form").classList.add("show");
  renderTemplatePhotoPreview();
  renderTemplatePsdPreview();
}
function renderTemplatePhotoPreview() {
  const el = $("#tp-photo-preview");
  if (!el) return;
  if (templatePhotoFile) {
    el.innerHTML = `<div class="small">New photo staged: ${esc(templatePhotoFile.name)}</div>`;
  } else if (templatePhotoExisting && !templatePhotoRemoved) {
    el.innerHTML = `<div style="position:relative;width:120px"><img src="${esc(templatePhotoExisting)}" style="width:120px;height:120px;object-fit:cover;border-radius:8px;cursor:zoom-in" onclick="openImageLightbox('${esc(templatePhotoExisting)}')"><button type="button" class="btn danger small" style="position:absolute;top:4px;right:4px;padding:2px 6px" onclick="removeTemplatePhoto()">×</button></div>`;
  } else {
    el.innerHTML = '<div class="small">No photo yet.</div>';
  }
}
function stageTemplatePhoto(file) {
  if (!file) return;
  templatePhotoFile = file;
  templatePhotoRemoved = false;
  renderTemplatePhotoPreview();
}
function removeTemplatePhoto() {
  templatePhotoRemoved = true;
  templatePhotoFile = null;
  renderTemplatePhotoPreview();
}
function renderTemplatePsdPreview() {
  const el = $("#tp-psd-preview");
  if (!el) return;
  if (templatePsdFile) {
    el.innerHTML = `<div class="small">New PSD staged: ${esc(templatePsdFile.name)}</div>`;
  } else if (templatePsdExisting && !templatePsdRemoved) {
    el.innerHTML = `<span class="filepill">🎨 <a href="${esc(templatePsdExisting)}" target="_blank">${esc(templatePsdFileNameExisting || "template.psd")}</a><button onclick="removeTemplatePsd()">×</button></span>`;
  } else {
    el.innerHTML = '<div class="small">No PSD uploaded yet.</div>';
  }
}
function stageTemplatePsd(file) {
  if (!file) return;
  templatePsdFile = file;
  templatePsdRemoved = false;
  renderTemplatePsdPreview();
}
function removeTemplatePsd() {
  templatePsdRemoved = true;
  templatePsdFile = null;
  renderTemplatePsdPreview();
}
async function saveTemplate(id) {
  const code = $("#tp-code").value.trim();
  if (!code) { toast("Factory code is required", true); return; }
  const btn = $("#tp-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const existingTemplate = id ? templates.find(x => x.id === id) : null;
    const lineageId = templateDupSourceId || (existingTemplate ? existingTemplate.parent_template_id : null) || null;
    const payload = {
      factory_code: code,
      garment_type: $("#tp-garment-type").value || "",
      name: $("#tp-name").value.trim(),
      description: $("#tp-desc").value.trim(),
      parent_template_id: lineageId,
    };
    let templateId = id;
    if (id) {
      const { error } = await sb.from("topstone_templates").update(payload).eq("id", id);
      if (error) throw error;
    } else {
      const { data, error } = await sb.from("topstone_templates").insert(payload).select().single();
      if (error) throw error;
      templateId = data.id;
    }
    // photo
    if (templatePhotoFile) {
      const path = `${code}/photo_${Date.now()}_${slugFile(templatePhotoFile.name)}`;
      const url = await uploadFile(BUCKET_TEMPLATES, path, templatePhotoFile);
      const { error: imgErr } = await sb.from("topstone_templates").update({ photo_url: url }).eq("id", templateId);
      if (imgErr) throw imgErr;
      if (id && templatePhotoExisting) await removeStorageObject(BUCKET_TEMPLATES, templatePhotoExisting);
    } else if (templatePhotoRemoved && templatePhotoExisting) {
      const { error: clrErr } = await sb.from("topstone_templates").update({ photo_url: "" }).eq("id", templateId);
      if (clrErr) throw clrErr;
      if (id) await removeStorageObject(BUCKET_TEMPLATES, templatePhotoExisting);
    } else if (!id && templatePhotoExisting) {
      // duplicate, pre-filled with the source's photo and not changed —
      // point the new row at the same file, no re-upload and no touching the source's file
      const { error: reuseErr } = await sb.from("topstone_templates").update({ photo_url: templatePhotoExisting }).eq("id", templateId);
      if (reuseErr) throw reuseErr;
    }
    // psd
    if (templatePsdFile) {
      const path = `${code}/psd_${Date.now()}_${slugFile(templatePsdFile.name)}`;
      const url = await uploadFile(BUCKET_TEMPLATES, path, templatePsdFile);
      const { error: psdErr } = await sb.from("topstone_templates").update({ psd_url: url, psd_file_name: templatePsdFile.name }).eq("id", templateId);
      if (psdErr) throw psdErr;
      if (id && templatePsdExisting) await removeStorageObject(BUCKET_TEMPLATES, templatePsdExisting);
    } else if (templatePsdRemoved && templatePsdExisting) {
      const { error: clrErr } = await sb.from("topstone_templates").update({ psd_url: "", psd_file_name: "" }).eq("id", templateId);
      if (clrErr) throw clrErr;
      if (id) await removeStorageObject(BUCKET_TEMPLATES, templatePsdExisting);
    } else if (!id && templatePsdExisting) {
      const { error: reuseErr } = await sb.from("topstone_templates").update({ psd_url: templatePsdExisting, psd_file_name: templatePsdFileNameExisting }).eq("id", templateId);
      if (reuseErr) throw reuseErr;
    }
    toast(`${templateDupSourceId ? "Duplicate" : "Template"} ${code} saved ✓`);
    closeAllModals();
    await loadTemplates();
    await loadProducts(); // refresh template pickers/labels shown on products
  } catch (e) {
    toast("Error: " + e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save Template";
  }
}
function openTemplateDetail(id) {
  const t = templates.find(x => x.id === id);
  if (!t) return;
  const typeLabel = (PRODUCT_TYPES.find(x => x.value === t.garment_type) || {}).label || t.garment_type || "—";
  const basedOn = t.parent_template_id ? templates.find(x => x.id === t.parent_template_id) : null;
  const derivedInto = templates.filter(x => x.parent_template_id === id);
  const usedBy = products.filter(p => p.template_id === id);
  $("#modal-template-detail-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${esc(t.factory_code)} <span style="color:var(--muted);font-weight:400">— ${esc(t.name || typeLabel)}</span></h2>
    <div class="row-meta">
      <span class="badge mid">${esc(typeLabel)}</span>
      ${t.psd_url ? '<span class="badge premium">PSD ✓</span>' : '<span class="badge review">No PSD</span>'}
    </div>
    ${basedOn ? `<p class="small">Based on <a href="#" onclick="closeAllModals();openTemplateDetail('${basedOn.id}');return false">${esc(basedOn.factory_code)} — ${esc(basedOn.name || "")}</a></p>` : ""}
    ${t.description ? `<p class="small">${esc(t.description)}</p>` : ""}
    ${t.photo_url ? `<div class="gallery"><img src="${esc(t.photo_url)}" onclick="openImageLightbox('${esc(t.photo_url)}')"></div>` : ""}
    <label>PSD file</label>
    <div>${t.psd_url ? `<span class="filepill">🎨 <a href="${esc(t.psd_url)}" target="_blank">${esc(t.psd_file_name || "template.psd")}</a></span>` : '<div class="small">No PSD uploaded yet.</div>'}</div>
    ${usedBy.length ? `<div class="small" style="margin-top:10px">Used by ${usedBy.length} product${usedBy.length > 1 ? "s" : ""}: ${usedBy.map(p => esc(p.code)).join(", ")}</div>` : ""}
    ${derivedInto.length ? `<div class="small" style="margin-top:10px">Duplicated into: ${derivedInto.map(d => `<a href="#" onclick="closeAllModals();openTemplateDetail('${d.id}');return false">${esc(d.factory_code)}</a>`).join(", ")}</div>` : ""}
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" onclick="closeAllModals();openTemplateForm('${t.id}')">Edit</button>
      <button class="btn" onclick="closeAllModals();openTemplateForm(null,'${t.id}')">⧉ Duplicate</button>
      <button class="btn danger" onclick="deleteTemplate('${t.id}')">Delete</button>
    </div>`;
  closeAllModals();
  $("#modal-template-detail").classList.add("show");
}
async function deleteTemplate(id) {
  const t = templates.find(x => x.id === id);
  if (!t) return;
  const derivedInto = templates.filter(x => x.parent_template_id === id);
  const usedBy = products.filter(p => p.template_id === id);
  let confirmMsg = `Delete template ${t.factory_code}?`;
  if (usedBy.length) confirmMsg += ` ${usedBy.length} product(s) using it will be left without a template.`;
  if (derivedInto.length) confirmMsg += ` ${derivedInto.length} template(s) duplicated from it keep their own copy — they'll just lose the "Based on" reference.`;
  if (!confirm(confirmMsg)) return;
  if (t.photo_url) await removeStorageObject(BUCKET_TEMPLATES, t.photo_url);
  if (t.psd_url) await removeStorageObject(BUCKET_TEMPLATES, t.psd_url);
  const { error } = await sb.from("topstone_templates").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  toast("Template deleted");
  closeAllModals();
  await loadTemplates();
  await loadProducts();
}

// =====================================================================
// MATERIALS — peer catalog to Fabrics/Pads: bands/grippers and zippers from our
// own factory's materials listing (tarstone.com). Assigned into products as a
// simple list with notes (see productMaterialRows in PRODUCTS below) — a product
// can use several materials, unlike the single-select Template field.
// =====================================================================
async function loadMaterials() {
  const grid = $("#material-grid");
  if (grid) grid.innerHTML = '<div class="empty">Loading materials…</div>';
  const { data, error } = await sb.from("topstone_materials").select("*").order("category").order("code");
  if (error) { toast("Error loading materials: " + error.message, true); return; }
  materials = data || [];
  renderMaterials();
}
function materialOptionLabel(m) { return m.code + (m.name ? " — " + m.name : ""); }
function renderMaterials() {
  const grid = $("#material-grid");
  if (!grid) return;
  const q = ($("#mt-search").value || "").toLowerCase();
  const cat = $("#mt-category") ? $("#mt-category").value : "";
  let rows = materials.filter(m => {
    if (cat && m.category !== cat) return false;
    if (q && !(m.code + " " + m.name).toLowerCase().includes(q)) return false;
    return true;
  });
  if (!rows.length) { grid.innerHTML = '<div class="empty">No materials yet. Add the first one with "+ Add Material".</div>'; return; }
  grid.innerHTML = rows.map(m => `
    <div class="card">
      <div class="thumb" onclick="${m.image_url ? `openImageLightbox('${esc(m.image_url)}')` : `openMaterialDetail('${m.id}')`}">${m.image_url ? `<img loading="lazy" src="${esc(m.image_url)}">` : '<div class="noimg">No image</div>'}</div>
      <div class="body" onclick="openMaterialDetail('${m.id}')">
        <div class="code">${esc(m.code)}</div>
        <div class="name">${esc(m.name || "—")}</div>
        <div class="row-meta"><span class="badge mid">${esc(materialCategoryLabel(m.category))}</span></div>
      </div>
    </div>`).join("");
}
let materialPhotoFile = null, materialPhotoExisting = "", materialPhotoRemoved = false;
function openMaterialForm(id) {
  const m = id ? materials.find(x => x.id === id) : null;
  materialPhotoFile = null;
  materialPhotoExisting = m ? (m.image_url || "") : "";
  materialPhotoRemoved = false;
  $("#modal-material-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${m ? "Edit Material" : "Add Material"}</h2>
    <div class="formgrid">
      <div><label>Factory code *</label><input id="mt-code-field" value="${m ? esc(m.code) : ""}" placeholder="e.g. FL07054"></div>
      <div><label>Category</label>
        <select id="mt-category-field">
          ${MATERIAL_CATEGORIES.map(c => `<option value="${c.value}" ${m?.category === c.value ? "selected" : ""}>${c.label}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>Name</label><input id="mt-name-field" value="${m ? esc(m.name) : ""}" placeholder="e.g. Plain Knit Glue-Dropped Webbing"></div>
      <div class="full"><label>Description</label><textarea id="mt-desc-field" rows="2">${m ? esc(m.description) : ""}</textarea></div>
      <div>
        <label>Photo</label>
        <div id="mt-photo-preview"></div>
        <input type="file" accept="image/*" onchange="stageMaterialPhoto(this.files[0])">
      </div>
    </div>
    <div style="margin-top:18px;display:flex;gap:8px">
      <button class="btn primary" id="mt-save-btn" onclick="saveMaterial('${m ? m.id : ""}')">Save Material</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>
  `;
  closeAllModals();
  $("#modal-material-form").classList.add("show");
  renderMaterialPhotoPreview();
}
function renderMaterialPhotoPreview() {
  const el = $("#mt-photo-preview");
  if (!el) return;
  if (materialPhotoFile) {
    el.innerHTML = `<div class="small">New photo staged: ${esc(materialPhotoFile.name)}</div>`;
  } else if (materialPhotoExisting && !materialPhotoRemoved) {
    el.innerHTML = `<div style="position:relative;width:120px"><img src="${esc(materialPhotoExisting)}" style="width:120px;height:120px;object-fit:cover;border-radius:8px;cursor:zoom-in" onclick="openImageLightbox('${esc(materialPhotoExisting)}')"><button type="button" class="btn danger small" style="position:absolute;top:4px;right:4px;padding:2px 6px" onclick="removeMaterialPhoto()">×</button></div>`;
  } else {
    el.innerHTML = '<div class="small">No photo yet.</div>';
  }
}
function stageMaterialPhoto(file) {
  if (!file) return;
  materialPhotoFile = file;
  materialPhotoRemoved = false;
  renderMaterialPhotoPreview();
}
function removeMaterialPhoto() {
  materialPhotoRemoved = true;
  materialPhotoFile = null;
  renderMaterialPhotoPreview();
}
async function saveMaterial(id) {
  const code = $("#mt-code-field").value.trim();
  if (!code) { toast("Factory code is required", true); return; }
  const btn = $("#mt-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const payload = {
      code,
      category: $("#mt-category-field").value,
      name: $("#mt-name-field").value.trim(),
      description: $("#mt-desc-field").value.trim(),
    };
    let materialId = id;
    if (id) {
      const { error } = await sb.from("topstone_materials").update(payload).eq("id", id);
      if (error) throw error;
    } else {
      const { data, error } = await sb.from("topstone_materials").insert(payload).select().single();
      if (error) throw error;
      materialId = data.id;
    }
    if (materialPhotoFile) {
      const path = `${$("#mt-category-field").value}/${code}_${Date.now()}_${slugFile(materialPhotoFile.name)}`;
      const url = await uploadFile(BUCKET_MATERIALS, path, materialPhotoFile);
      const { error: imgErr } = await sb.from("topstone_materials").update({ image_url: url }).eq("id", materialId);
      if (imgErr) throw imgErr;
      if (id && materialPhotoExisting) await removeStorageObject(BUCKET_MATERIALS, materialPhotoExisting);
    } else if (materialPhotoRemoved && materialPhotoExisting) {
      const { error: clrErr } = await sb.from("topstone_materials").update({ image_url: "" }).eq("id", materialId);
      if (clrErr) throw clrErr;
      if (id) await removeStorageObject(BUCKET_MATERIALS, materialPhotoExisting);
    }
    toast(`Material ${code} saved ✓`);
    closeAllModals();
    await loadMaterials();
    await loadProducts(); // refresh material pickers/labels shown on products
  } catch (e) {
    toast("Error: " + e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save Material";
  }
}
function openMaterialDetail(id) {
  const m = materials.find(x => x.id === id);
  if (!m) return;
  const usedBy = products.filter(p => (p.material_ids || []).includes(id));
  $("#modal-material-detail-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${esc(m.code)} <span style="color:var(--muted);font-weight:400">— ${esc(m.name || "Material")}</span></h2>
    <div class="row-meta"><span class="badge mid">${esc(materialCategoryLabel(m.category))}</span></div>
    ${m.description ? `<p class="small">${esc(m.description)}</p>` : ""}
    ${m.image_url ? `<div class="gallery"><img src="${esc(m.image_url)}" onclick="openImageLightbox('${esc(m.image_url)}')"></div>` : ""}
    ${usedBy.length ? `<div class="small" style="margin-top:10px">Used by ${usedBy.length} product${usedBy.length > 1 ? "s" : ""}: ${usedBy.map(p => esc(p.code)).join(", ")}</div>` : ""}
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" onclick="closeAllModals();openMaterialForm('${m.id}')">Edit</button>
      <button class="btn danger" onclick="deleteMaterial('${m.id}')">Delete</button>
    </div>`;
  closeAllModals();
  $("#modal-material-detail").classList.add("show");
}
async function deleteMaterial(id) {
  const m = materials.find(x => x.id === id);
  if (!m) return;
  if (!confirm(`Delete material ${m.code}? Any products using it will keep the material's code/notes but lose the catalog link.`)) return;
  if (m.image_url) await removeStorageObject(BUCKET_MATERIALS, m.image_url);
  const { error } = await sb.from("topstone_materials").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  toast("Material deleted");
  closeAllModals();
  await loadMaterials();
  await loadProducts();
}

// =====================================================================
// PRODUCTS — garment designs. A product here is the garment DESIGN:
// optional factory Template (PSD pattern) assignment, fabric/pad zones
// (with an optional color pick), logos, accessories/features, and a
// design-process status. A design can have "sub-code" variants
// (parent_product_id) that represent a variant of the main design with
// its own detail/photos. Sizes, quantities, pricing and production
// status live on ORDERS instead (see below) — that is a separate step
// once a design is approved.
// =====================================================================
async function loadProducts() {
  $("#product-rows").innerHTML = '<tr><td colspan="9" class="empty">Loading products…</td></tr>';
  const { data, error } = await sb.from("topstone_products").select("*").order("created_at", { ascending: false });
  if (error) { toast("Error loading products: " + error.message, true); return; }
  const { data: zones } = await sb.from("topstone_product_fabric_zones").select("product_id");
  const { data: logos } = await sb.from("topstone_product_logos").select("product_id");
  const { data: features } = await sb.from("topstone_product_features").select("product_id");
  const { data: files } = await sb.from("topstone_product_files").select("product_id");
  const { data: pmats } = await sb.from("topstone_product_materials").select("product_id, material_id");
  const zoneCounts = {}, logoCounts = {}, featureCounts = {}, fileCounts = {}, materialMap = {};
  (zones || []).forEach(z => zoneCounts[z.product_id] = (zoneCounts[z.product_id] || 0) + 1);
  (logos || []).forEach(l => logoCounts[l.product_id] = (logoCounts[l.product_id] || 0) + 1);
  (features || []).forEach(f => featureCounts[f.product_id] = (featureCounts[f.product_id] || 0) + 1);
  (files || []).forEach(f => fileCounts[f.product_id] = (fileCounts[f.product_id] || 0) + 1);
  (pmats || []).forEach(m => { if (m.material_id) (materialMap[m.product_id] = materialMap[m.product_id] || []).push(m.material_id); });
  products = (data || []).map(p => {
    const stage = designStages.find(s => s.id === p.design_stage_id);
    return {
      ...p,
      client_name: (clients.find(c => c.id === p.client_id) || {}).name || "",
      stage_name: stage ? stage.name : "",
      stage_is_final: stage ? stage.is_final : false,
      zone_count: zoneCounts[p.id] || 0,
      logo_count: logoCounts[p.id] || 0,
      feature_count: featureCounts[p.id] || 0,
      file_count: fileCounts[p.id] || 0,
      material_ids: materialMap[p.id] || [],
    };
  });
  renderProductTypeSelect();
  renderProducts();
  renderClients(); // refresh product counts on client tab
}
function renderProductTypeSelect() {
  const sel = $("#p-type");
  if (sel.options.length <= 1) {
    sel.innerHTML = '<option value="">All types</option>' + PRODUCT_TYPES.map(t => `<option value="${t.value}">${t.label}</option>`).join("");
  }
}
function approvedProductOptions() {
  // Only templates/variants flagged with a "final" design stage (e.g. Approved)
  // can be picked onto an order — keeps design and production cleanly separated.
  return products.filter(p => {
    const stage = designStages.find(s => s.id === p.design_stage_id);
    return !!(stage && stage.is_final);
  });
}
function renderProducts() {
  const q = ($("#p-search").value || "").toLowerCase();
  const type = $("#p-type").value;
  const clientId = $("#p-client").value;
  let rows = products.filter(p => !p.parent_product_id).filter(p => {
    if (type && p.product_type !== type) return false;
    if (clientId && p.client_id !== clientId) return false;
    if (q && !(p.code + " " + p.name + " " + p.client_name).toLowerCase().includes(q)) return false;
    return true;
  });
  const body = $("#product-rows");
  if (!rows.length) { body.innerHTML = '<tr><td colspan="9" class="empty">No products yet. Create the first one with "+ Create Product".</td></tr>'; return; }
  const typeLabel = v => (PRODUCT_TYPES.find(t => t.value === v) || {}).label || v;
  body.innerHTML = rows.map(p => {
    const variantCount = products.filter(x => x.parent_product_id === p.id).length;
    return `
    <tr style="cursor:pointer" onclick="openProductDetail('${p.id}')">
      <td><b style="color:var(--accent2)">${esc(p.code)}</b></td>
      <td>${esc(p.name || "—")}</td>
      <td><span class="badge mid">${esc(typeLabel(p.product_type))}</span></td>
      <td>${p.gender ? esc(p.gender) : '<span class="small">—</span>'}</td>
      <td>${esc(p.client_name || "—")}</td>
      <td>${p.stage_name ? `<span class="badge ${p.stage_is_final ? "premium" : "mid"}">${esc(p.stage_name)}</span>` : '<span class="small">—</span>'}</td>
      <td>${variantCount || "—"}</td>
      <td class="small">${fmtDate(p.created_at)}</td>
      <td onclick="event.stopPropagation()">
        <button class="btn small" onclick="openProductForm('${p.id}')">Edit</button>
        <button class="btn small" onclick="openProductForm(null,null,'${p.id}')">⧉ Duplicate</button>
        <button class="btn danger small" onclick="deleteProduct('${p.id}')">Delete</button>
      </td>
    </tr>`;
  }).join("");
}

let productZoneRows = [];     // [{item_type, fabric_id, pad_id, code, zone_name, notes, color_id, color_name_snapshot}]
let productMaterialRows = []; // [{material_id, code, notes}]
let productLogoRows = [];     // [{location, size_text, notes, existingUrl, newFile}]
let productFeatureRows = [];  // [{name, location, notes}]
let productFiles = [];        // existing: [{id,file_url,file_name,file_type}]
let productNewFiles = [];     // File objects staged
let productMainImageFile = null;
let productMainImageExisting = "";
let productMainImageRemoved = false;
let productFormParentId = null;

function openProductForm(id, parentId, duplicateSourceId) {
  const p = id ? products.find(x => x.id === id) : null;
  const parent = parentId ? products.find(x => x.id === parentId) : (p && p.parent_product_id ? products.find(x => x.id === p.parent_product_id) : null);
  const dupSource = duplicateSourceId ? products.find(x => x.id === duplicateSourceId) : null;
  // prefill: editing uses its own data (p); creating a new variant or a duplicate
  // pre-fills from the parent/original so the user only has to tweak what's different
  // (e.g. "already made the black bib, now want a blue one") instead of starting blank.
  const prefill = p || parent || dupSource;
  productFormParentId = parentId || (p ? p.parent_product_id : null) || null;
  productZoneRows = [];
  productMaterialRows = [];
  productLogoRows = [];
  productFeatureRows = [];
  productNewFiles = [];
  productFiles = [];
  productMainImageFile = null;
  productMainImageExisting = p ? (p.main_image_url || "") : (prefill ? (prefill.main_image_url || "") : "");
  productMainImageRemoved = false;
  const isVariant = !!productFormParentId;
  $("#modal-product-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${p ? (isVariant ? "Edit Variant" : "Edit Product") : (isVariant ? "Add Variant" : (dupSource ? "Duplicate Product" : "Create Product"))}</h2>
    ${isVariant ? `<div class="hint" style="margin:0 0 10px">${parent ? `Variant (sub-code) of <b>${esc(parent.code)}</b> — ${esc(parent.name || "")}. Pre-filled from the parent — just change what's different.` : "Variant (sub-code) of the parent template"}</div>` : ""}
    ${dupSource ? `<div class="hint" style="margin:0 0 10px">Duplicating <b>${esc(dupSource.code)}</b> — ${esc(dupSource.name || "")} as a brand-new product. Pre-filled with the same zones/logos/features — just change what's different (e.g. the color) and save.</div>` : ""}
    <div class="formgrid">
      <div><label>Garment type *</label>
        <select id="pf-type" ${p ? "disabled" : ""}>
          ${PRODUCT_TYPES.map(t => `<option value="${t.value}" ${(prefill ? prefill.product_type === t.value : false) ? "selected" : ""}>${t.label}</option>`).join("")}
        </select>
      </div>
      <div><label>Client</label>
        <div style="display:flex;gap:6px">
          <select id="pf-client" style="flex:1">
            <option value="">— no client —</option>
            ${clients.map(c => `<option value="${c.id}" ${(prefill ? prefill.client_id === c.id : false) ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
          </select>
          <button type="button" class="btn small" onclick="quickAddClient()">+ Client</button>
        </div>
      </div>
      <div><label>Gender</label>
        <select id="pf-gender">
          <option value="">— not specified —</option>
          ${GENDER_OPTIONS.map(g => `<option value="${esc(g)}" ${prefill?.gender === g ? "selected" : ""}>${esc(g)}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>${isVariant ? "Variant name" : "Product name"}</label><input id="pf-name" value="${p ? esc(p.name) : (dupSource ? esc((dupSource.name || "") + " (copy)") : "")}" placeholder="e.g. Team XYZ Jersey 2026"></div>
      ${isVariant ? `<div class="full"><label>What's different about this variant</label><input id="pf-variant-label" value="${p ? esc(p.variant_label) : ""}" placeholder="e.g. Alternate colorway, mesh back panel"></div>` : ""}
      <div class="full"><label>Description</label><textarea id="pf-desc" rows="3">${p ? esc(p.description) : (dupSource ? esc(dupSource.description || "") : "")}</textarea></div>
      <div><label>Design stage <a href="#" onclick="openDesignStageManager();return false" style="font-weight:400;font-size:11px;margin-left:8px">⚙ Manage stages</a></label>
        <select id="pf-stage">
          <option value="">— none —</option>
          ${designStages.map(s => `<option value="${s.id}" ${(p ? p.design_stage_id === s.id : (dupSource && dupSource.design_stage_id === s.id)) ? "selected" : ""}>${esc(s.name)}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>Template (factory PSD pattern) <a href="#" onclick="closeAllModals();switchView('plantillas');return false" style="font-weight:400;font-size:11px;margin-left:8px">⚙ Manage templates</a></label>
        <select id="pf-template">
          <option value="">— no template assigned —</option>
          ${templates.map(tp => `<option value="${tp.id}" ${prefill?.template_id === tp.id ? "selected" : ""}>${tp.parent_template_id ? "— " : ""}${esc(templateOptionLabel(tp))}</option>`).join("")}
        </select>
      </div>
      <div>
        <label>Product image</label>
        <div id="pf-main-image"></div>
        <input type="file" accept="image/*" onchange="stageMainImage(this.files[0])">
      </div>
    </div>

    <label>Zones (fabrics and pads)</label>
    <div class="hint" style="margin:0 0 6px">Add a row for each zone of the garment. Choose whether that zone uses a fabric or a pad, search by code or name, and pick a color if the fabric has one defined.</div>
    <div class="pfz-list" id="pf-zones"></div>
    <button type="button" class="btn small" onclick="addZoneRow()">+ Add Zone</button>

    <label style="margin-top:18px">Materials (bands, grippers, zippers) <a href="#" onclick="closeAllModals();switchView('materiales');return false" style="font-weight:400;font-size:11px;margin-left:8px">⚙ Manage materials</a></label>
    <div class="hint" style="margin:0 0 6px">Search by factory code or name. A product can use several materials (e.g. a shoulder-strap band plus a reverse-coil zipper).</div>
    <div class="pfz-list" id="pf-materials"></div>
    <button type="button" class="btn small" onclick="addMaterialRow()">+ Add Material</button>

    <label style="margin-top:18px">Logos</label>
    <div class="hint" style="margin:0 0 6px">Location and size of each logo/print, with artwork if you have it.</div>
    <div id="pf-logos"></div>
    <button type="button" class="btn small" onclick="addLogoRow()">+ Add Logo</button>

    <label style="margin-top:18px">Accessories / features</label>
    <div class="hint" style="margin:0 0 6px">Extras like silicone grip points, reflective trim, zippers, drawcords, mesh panels, etc.</div>
    <div id="pf-features"></div>
    <button type="button" class="btn small" onclick="addFeatureRow()">+ Add Feature</button>

    <label style="margin-top:18px">Files (photos, PDF, PSD, etc.)</label>
    <div id="pf-files-existing"></div>
    <input type="file" id="pf-file-input" multiple onchange="stageProductFiles(this.files)">
    <div id="pf-files-staged"></div>

    <div style="margin-top:18px;display:flex;gap:8px">
      <button class="btn primary" id="pf-save-btn" onclick="saveProduct('${p ? p.id : ""}')">${isVariant ? "Save Variant" : (dupSource ? "Save Duplicate" : "Save Product")}</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>
    ${p ? `<div class="hint" style="margin-top:10px">Code: <b>${esc(p.code)}</b></div>` : `<div class="hint" style="margin-top:10px">The code is generated automatically on save.</div>`}
  `;
  closeAllModals();
  $("#modal-product-form").classList.add("show");
  renderMainImagePreview();

  // editing an existing product/variant uses its own id; creating a brand-new variant or
  // a duplicate pre-fills zones/logos/features from the source (parent or duplicated product)
  const prefillSourceId = id || duplicateSourceId || parentId;
  if (prefillSourceId) {
    (async () => {
      const { data: zdata } = await sb.from("topstone_product_fabric_zones").select("*").eq("product_id", prefillSourceId).order("sort_order");
      productZoneRows = (zdata || []).map(z => ({
        item_type: z.item_type || "fabric",
        fabric_id: z.fabric_id, pad_id: z.pad_id,
        code: z.item_type === "pad" ? z.pad_code_snapshot : z.fabric_code_snapshot,
        zone_name: z.zone_name, notes: z.notes || "",
        color_id: z.color_id || null, color_name_snapshot: z.color_name_snapshot || "",
      }));
      const { data: mdata } = await sb.from("topstone_product_materials").select("*").eq("product_id", prefillSourceId).order("sort_order");
      productMaterialRows = (mdata || []).map(m => ({
        material_id: m.material_id, code: m.material_code_snapshot || "", notes: m.notes || "",
      }));
      const { data: ldata } = await sb.from("topstone_product_logos").select("*").eq("product_id", prefillSourceId).order("sort_order");
      productLogoRows = (ldata || []).map(l => ({
        location: l.location || "", size_text: l.size_text || "", notes: l.notes || "",
        existingUrl: l.artwork_url || "", newFile: null,
      }));
      const { data: fedata } = await sb.from("topstone_product_features").select("*").eq("product_id", prefillSourceId).order("sort_order");
      productFeatureRows = (fedata || []).map(f => ({ name: f.name || "", location: f.location || "", notes: f.notes || "" }));
      if (id) {
        // only a true edit also carries over generic file attachments (PDFs, etc.)
        const { data: fdata } = await sb.from("topstone_product_files").select("*").eq("product_id", id);
        productFiles = fdata || [];
        renderExistingFiles();
      }
      renderZoneRows();
      renderMaterialRows();
      renderLogoRows();
      renderFeatureRows();
    })();
  } else {
    addZoneRow();
    renderMaterialRows();
  }
}
function renderMainImagePreview() {
  const el = $("#pf-main-image");
  if (!el) return;
  if (productMainImageFile) {
    el.innerHTML = `<div class="small">New photo staged: ${esc(productMainImageFile.name)}</div>`;
  } else if (productMainImageExisting && !productMainImageRemoved) {
    el.innerHTML = `<div style="position:relative;width:120px"><img src="${esc(productMainImageExisting)}" style="width:120px;height:120px;object-fit:cover;border-radius:8px;cursor:zoom-in" onclick="openImageLightbox('${esc(productMainImageExisting)}')"><button type="button" class="btn danger small" style="position:absolute;top:4px;right:4px;padding:2px 6px" onclick="removeMainImage()">×</button></div>`;
  } else {
    el.innerHTML = '<div class="small">No photo yet.</div>';
  }
}
function stageMainImage(file) {
  if (!file) return;
  productMainImageFile = file;
  productMainImageRemoved = false;
  renderMainImagePreview();
}
function removeMainImage() {
  productMainImageRemoved = true;
  productMainImageFile = null;
  renderMainImagePreview();
}
function quickAddClient() {
  window.__lastCreatedClientId = null;
  openClientForm(null);
  // after saving, the client list refreshes; hook a one-time listener to reselect
  // the newly created client (tracked by id, not array position) once the modal closes:
  const check = setInterval(() => {
    if (!$("#modal-client-form").classList.contains("show")) {
      clearInterval(check);
      const opts = '<option value="">— no client —</option>' + clients.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
      const selIds = ["pf-client", "of-client"];
      selIds.forEach(sid => {
        const sel = $("#" + sid);
        if (sel) {
          sel.innerHTML = sid === "of-client" ? ('<option value="">— no client —</option>' + clients.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")) : opts;
          if (window.__lastCreatedClientId) sel.value = window.__lastCreatedClientId;
        }
      });
    }
  }, 400);
}
function renderZoneRows() {
  $("#pf-zones").innerHTML = productZoneRows.map((z, i) => {
    const isPad = z.item_type === "pad";
    const fab = !isPad ? fabrics.find(f => f.id === z.fabric_id) : null;
    const itemName = isPad ? (pads.find(p => p.id === z.pad_id)?.name || "") : (fab?.name || "");
    const colors = fab ? (fab.colors || []) : [];
    return `
    <div class="zone-row">
      <div><label style="margin:0 0 3px">Type</label>
        <select onchange="setZoneItemType(${i}, this.value)">
          <option value="fabric" ${!isPad ? "selected" : ""}>Fabric</option>
          <option value="pad" ${isPad ? "selected" : ""}>Pad</option>
        </select>
      </div>
      <div class="autocomplete">
        <label style="margin:0 0 3px">${isPad ? "Pad" : "Fabric"}</label>
        <input value="${z.code ? esc(z.code + " — " + itemName) : ""}"
               placeholder="Search code or name…"
               oninput="itemAutocomplete(this, ${i})" onfocus="itemAutocomplete(this, ${i})">
        <div class="ac-list" id="ac-list-${i}"></div>
      </div>
      <div><label style="margin:0 0 3px">Color</label>
        <select onchange="setZoneColor(${i}, this.value)" ${isPad || !colors.length ? "disabled" : ""}>
          <option value="">${isPad ? "— n/a —" : (colors.length ? "— any / not specified —" : "— no colors defined —")}</option>
          ${colors.map(c => `<option value="${c.id}" ${z.color_id === c.id ? "selected" : ""}>${esc(c.color_name)}${c.notes ? " — " + esc(c.notes) : ""}</option>`).join("")}
        </select>
        ${(() => {
          const sel = !isPad ? colors.find(c => c.id === z.color_id) : null;
          if (!sel) return "";
          return `<div style="display:flex;align-items:center;gap:6px;margin-top:4px">
            ${sel.image_url ? `<img src="${esc(sel.image_url)}" style="width:22px;height:22px;object-fit:cover;border-radius:4px;cursor:zoom-in" onclick="openImageLightbox('${esc(sel.image_url)}')">`
              : (sel.color_hex ? `<span class="swatch" style="width:16px;height:16px;border-radius:4px;background:${esc(sel.color_hex)}"></span>` : "")}
            <span class="small">${esc(sel.color_name)}${sel.notes ? " — " + esc(sel.notes) : ""}</span>
          </div>`;
        })()}
      </div>
      <div><label style="margin:0 0 3px">Zone / use</label><input value="${esc(z.zone_name || "")}" placeholder="e.g. Sleeves" oninput="productZoneRows[${i}].zone_name=this.value"></div>
      <div><label style="margin:0 0 3px">Notes</label><input value="${esc(z.notes || "")}" oninput="productZoneRows[${i}].notes=this.value"></div>
      <button type="button" class="btn danger small" onclick="removeZoneRow(${i})">×</button>
    </div>`;
  }).join("");
}
function addZoneRow() {
  productZoneRows.push({ item_type: "fabric", fabric_id: null, pad_id: null, code: "", zone_name: "", notes: "", color_id: null, color_name_snapshot: "" });
  renderZoneRows();
}
function removeZoneRow(i) { productZoneRows.splice(i, 1); renderZoneRows(); }
function setZoneItemType(i, type) {
  productZoneRows[i].item_type = type;
  productZoneRows[i].fabric_id = null;
  productZoneRows[i].pad_id = null;
  productZoneRows[i].code = "";
  productZoneRows[i].color_id = null;
  productZoneRows[i].color_name_snapshot = "";
  renderZoneRows();
}
function setZoneColor(i, colorId) {
  const z = productZoneRows[i];
  const fab = fabrics.find(f => f.id === z.fabric_id);
  const c = fab ? (fab.colors || []).find(x => x.id === colorId) : null;
  z.color_id = c ? c.id : null;
  z.color_name_snapshot = c ? c.color_name : "";
  renderZoneRows();
}
function itemAutocomplete(input, i) {
  const q = input.value.toLowerCase();
  const list = $("#ac-list-" + i);
  const isPad = productZoneRows[i].item_type === "pad";
  const source = isPad ? pads : fabrics;
  const matches = source.filter(x => !q || (x.code + " " + x.name).toLowerCase().includes(q)).slice(0, 30);
  list.innerHTML = matches.map(x => `<div class="ac-item" onmousedown="selectItemForZone(${i}, '${x.id}')">${esc(x.code)} — ${esc(x.name)}</div>`).join("") || '<div class="ac-item">No results</div>';
  list.classList.add("show");
  input.onblur = () => setTimeout(() => list.classList.remove("show"), 200);
}
function selectItemForZone(i, itemId) {
  const isPad = productZoneRows[i].item_type === "pad";
  const x = (isPad ? pads : fabrics).find(v => v.id === itemId);
  if (!x) return;
  if (isPad) { productZoneRows[i].pad_id = x.id; } else { productZoneRows[i].fabric_id = x.id; }
  productZoneRows[i].code = x.code;
  productZoneRows[i].color_id = null;
  productZoneRows[i].color_name_snapshot = "";
  renderZoneRows();
}
function renderMaterialRows() {
  const el = $("#pf-materials");
  if (!el) return;
  el.innerHTML = productMaterialRows.map((m, i) => {
    const mat = m.material_id ? materials.find(x => x.id === m.material_id) : null;
    return `
    <div class="zone-row">
      <div class="autocomplete">
        <label style="margin:0 0 3px">Material</label>
        <input value="${m.code ? esc(m.code + (mat ? " — " + mat.name : "")) : ""}"
               placeholder="Search code or name…"
               oninput="materialAutocomplete(this, ${i})" onfocus="materialAutocomplete(this, ${i})">
        <div class="ac-list" id="mac-list-${i}"></div>
      </div>
      <div>
        ${mat ? `<div style="display:flex;align-items:center;gap:6px;margin-top:20px">
          ${mat.image_url ? `<img src="${esc(mat.image_url)}" style="width:30px;height:30px;object-fit:cover;border-radius:6px;cursor:zoom-in" onclick="openImageLightbox('${esc(mat.image_url)}')">` : ""}
          <span class="badge mid">${esc(materialCategoryLabel(mat.category))}</span>
        </div>` : ""}
      </div>
      <div><label style="margin:0 0 3px">Notes</label><input value="${esc(m.notes || "")}" oninput="productMaterialRows[${i}].notes=this.value"></div>
      <button type="button" class="btn danger small" onclick="removeMaterialRow(${i})">×</button>
    </div>`;
  }).join("") || '<div class="small">No materials added.</div>';
}
function addMaterialRow() {
  productMaterialRows.push({ material_id: null, code: "", notes: "" });
  renderMaterialRows();
}
function removeMaterialRow(i) { productMaterialRows.splice(i, 1); renderMaterialRows(); }
function materialAutocomplete(input, i) {
  const q = input.value.toLowerCase();
  const list = $("#mac-list-" + i);
  const matches = materials.filter(x => !q || (x.code + " " + x.name).toLowerCase().includes(q)).slice(0, 30);
  list.innerHTML = matches.map(x => `<div class="ac-item" onmousedown="selectMaterialForRow(${i}, '${x.id}')">${esc(x.code)} — ${esc(x.name)} <span class="small">(${esc(materialCategoryLabel(x.category))})</span></div>`).join("") || '<div class="ac-item">No results</div>';
  list.classList.add("show");
  input.onblur = () => setTimeout(() => list.classList.remove("show"), 200);
}
function selectMaterialForRow(i, materialId) {
  const x = materials.find(v => v.id === materialId);
  if (!x) return;
  productMaterialRows[i].material_id = x.id;
  productMaterialRows[i].code = x.code;
  renderMaterialRows();
}
function renderLogoRows() {
  $("#pf-logos").innerHTML = productLogoRows.map((l, i) => `
    <div class="color-row">
      <div><label style="margin:0 0 3px">Location</label><input value="${esc(l.location || "")}" placeholder="e.g. Left chest" oninput="productLogoRows[${i}].location=this.value"></div>
      <div><label style="margin:0 0 3px">Size</label><input value="${esc(l.size_text || "")}" placeholder="e.g. 8 x 4 cm" oninput="productLogoRows[${i}].size_text=this.value"></div>
      <div><label style="margin:0 0 3px">Notes</label><input value="${esc(l.notes || "")}" oninput="productLogoRows[${i}].notes=this.value"></div>
      <div>
        <label style="margin:0 0 3px">Artwork</label>
        ${l.existingUrl && !l.newFile ? `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px"><img src="${esc(l.existingUrl)}" style="width:30px;height:30px;object-fit:cover;border-radius:6px;cursor:zoom-in" onclick="openImageLightbox('${esc(l.existingUrl)}')"><button type="button" class="btn danger small" style="padding:2px 6px" onclick="productLogoRows[${i}].existingUrl='';renderLogoRows()">×</button></div>` : ""}
        <input type="file" accept="image/*" onchange="stageLogoArt(${i}, this.files[0])">
      </div>
      <button type="button" class="btn danger small" onclick="removeLogoRow(${i})">×</button>
    </div>`).join("") || '<div class="small">No logos added.</div>';
}
function addLogoRow() {
  productLogoRows.push({ location: "", size_text: "", notes: "", existingUrl: "", newFile: null });
  renderLogoRows();
}
function removeLogoRow(i) { productLogoRows.splice(i, 1); renderLogoRows(); }
function stageLogoArt(i, file) {
  if (!file) return;
  productLogoRows[i].newFile = file;
  renderLogoRows();
}
function renderFeatureRows() {
  $("#pf-features").innerHTML = productFeatureRows.map((f, i) => `
    <div class="feature-row">
      <div><label style="margin:0 0 3px">Feature</label><input value="${esc(f.name || "")}" placeholder="e.g. Silicone grip points" oninput="productFeatureRows[${i}].name=this.value"></div>
      <div><label style="margin:0 0 3px">Location</label><input value="${esc(f.location || "")}" placeholder="e.g. Leg hem" oninput="productFeatureRows[${i}].location=this.value"></div>
      <div><label style="margin:0 0 3px">Notes</label><input value="${esc(f.notes || "")}" oninput="productFeatureRows[${i}].notes=this.value"></div>
      <button type="button" class="btn danger small" onclick="removeFeatureRow(${i})">×</button>
    </div>`).join("") || '<div class="small">No accessories/features added.</div>';
}
function addFeatureRow() {
  productFeatureRows.push({ name: "", location: "", notes: "" });
  renderFeatureRows();
}
function removeFeatureRow(i) { productFeatureRows.splice(i, 1); renderFeatureRows(); }
function renderExistingFiles() {
  $("#pf-files-existing").innerHTML = productFiles.map(f => `
    <span class="filepill">${fileIcon(f.file_type)} <a href="${esc(f.file_url)}" target="_blank">${esc(f.file_name)}</a>
      <button onclick="removeExistingProductFile('${f.id}', this)">×</button></span>`).join("");
}
async function removeExistingProductFile(fid, btn) {
  const f = productFiles.find(x => x.id === fid);
  if (!f) return;
  if (!confirm(`Remove file "${f.file_name}"?`)) return;
  try {
    const { error } = await sb.from("topstone_product_files").delete().eq("id", fid);
    if (error) throw error;
    await removeStorageObject(BUCKET_PRODUCTS, f.file_url);
    productFiles = productFiles.filter(x => x.id !== fid);
    btn.parentElement.remove();
    toast("File removed");
  } catch (e) {
    toast("Error removing file: " + e.message, true);
  }
}
function stageProductFiles(fileList) {
  productNewFiles.push(...Array.from(fileList));
  $("#pf-files-staged").innerHTML = productNewFiles.map((f, i) =>
    `<span class="filepill">${fileIcon(fileKind(f.name))} ${esc(f.name)}<button onclick="productNewFiles.splice(${i},1);stageProductFiles([])">×</button></span>`).join("");
}
async function saveProduct(id) {
  const type = $("#pf-type").value;
  const btn = $("#pf-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const validZones = productZoneRows.filter(z => (z.item_type === "pad" ? z.pad_id : z.fabric_id) && z.zone_name.trim());
    const validMaterials = productMaterialRows.filter(m => m.material_id);
    const validLogos = productLogoRows.filter(l => l.location.trim() || l.size_text.trim() || l.notes.trim() || l.existingUrl || l.newFile);
    const validFeatures = productFeatureRows.filter(f => f.name.trim());
    const stageVal = $("#pf-stage").value;
    const variantLabelInput = $("#pf-variant-label");
    const payload = {
      product_type: type,
      client_id: $("#pf-client").value || null,
      gender: $("#pf-gender").value || null,
      template_id: $("#pf-template").value || null,
      name: $("#pf-name").value.trim(),
      description: $("#pf-desc").value.trim(),
      design_stage_id: stageVal || null,
      parent_product_id: productFormParentId || null,
      variant_label: variantLabelInput ? variantLabelInput.value.trim() : "",
    };
    let productId = id, code, baseCode;
    if (id) {
      const existing = products.find(p => p.id === id);
      baseCode = existing.base_code || existing.code;
      code = baseCode + genderCodeLetter(payload.gender);
      const { error } = await sb.from("topstone_products").update({ ...payload, code }).eq("id", id);
      if (error) throw error;
    } else {
      const parent = productFormParentId ? products.find(p => p.id === productFormParentId) : null;
      if (parent) {
        // "+ Add Variant" of an existing design (e.g. the Women's version of a Men's bib) —
        // reuse the parent's base number instead of pulling a new one from the counter.
        baseCode = parent.base_code || parent.code;
      } else {
        const { data: codeData, error: codeErr } = await sb.rpc("topstone_next_product_code", { p_type: type });
        if (codeErr) throw codeErr;
        baseCode = codeData;
      }
      code = baseCode + genderCodeLetter(payload.gender);
      const { data, error } = await sb.from("topstone_products").insert({ ...payload, code, base_code: baseCode }).select().single();
      if (error) throw error;
      productId = data.id;
    }

    // main image
    if (productMainImageFile) {
      const path = `${code}/main_${Date.now()}_${slugFile(productMainImageFile.name)}`;
      const url = await uploadFile(BUCKET_PRODUCTS, path, productMainImageFile);
      const { error: imgErr } = await sb.from("topstone_products").update({ main_image_url: url }).eq("id", productId);
      if (imgErr) throw imgErr;
      if (productMainImageExisting) await removeStorageObject(BUCKET_PRODUCTS, productMainImageExisting);
    } else if (productMainImageRemoved && productMainImageExisting) {
      const { error: clrErr } = await sb.from("topstone_products").update({ main_image_url: "" }).eq("id", productId);
      if (clrErr) throw clrErr;
      await removeStorageObject(BUCKET_PRODUCTS, productMainImageExisting);
    } else if (!id && productMainImageExisting) {
      // new product (variant/duplicate) pre-filled with the source's photo and not
      // changed/removed — just point the new row at the same image, no re-upload needed
      const { error: reuseErr } = await sb.from("topstone_products").update({ main_image_url: productMainImageExisting }).eq("id", productId);
      if (reuseErr) throw reuseErr;
    }

    // zones: clear + reinsert (simple + reliable)
    await sb.from("topstone_product_fabric_zones").delete().eq("product_id", productId);
    if (validZones.length) {
      const { error: zErr } = await sb.from("topstone_product_fabric_zones").insert(validZones.map((z, i) => {
        const isPad = z.item_type === "pad";
        return {
          product_id: productId, item_type: isPad ? "pad" : "fabric",
          fabric_id: isPad ? null : z.fabric_id, pad_id: isPad ? z.pad_id : null,
          fabric_code_snapshot: isPad ? "" : z.code, pad_code_snapshot: isPad ? z.code : "",
          color_id: isPad ? null : (z.color_id || null),
          color_name_snapshot: isPad ? "" : (z.color_name_snapshot || ""),
          zone_name: z.zone_name.trim(), notes: z.notes.trim(), sort_order: i,
        };
      }));
      if (zErr) throw zErr;
    }

    // materials: clear + reinsert (simple + reliable, same pattern as zones)
    await sb.from("topstone_product_materials").delete().eq("product_id", productId);
    if (validMaterials.length) {
      const { error: mErr } = await sb.from("topstone_product_materials").insert(validMaterials.map((m, i) => ({
        product_id: productId, material_id: m.material_id, material_code_snapshot: m.code, notes: m.notes.trim(), sort_order: i,
      })));
      if (mErr) throw mErr;
    }

    // logos: clear + reinsert (uploading any new artwork first)
    await sb.from("topstone_product_logos").delete().eq("product_id", productId);
    for (let i = 0; i < validLogos.length; i++) {
      const l = validLogos[i];
      let artworkUrl = l.existingUrl || "";
      if (l.newFile) {
        const path = `${code}/logos/${Date.now()}_${slugFile(l.newFile.name)}`;
        artworkUrl = await uploadFile(BUCKET_PRODUCTS, path, l.newFile);
      }
      const { error: lErr } = await sb.from("topstone_product_logos").insert({
        product_id: productId, location: l.location.trim(), size_text: l.size_text.trim(),
        artwork_url: artworkUrl, notes: l.notes.trim(), sort_order: i,
      });
      if (lErr) throw lErr;
    }

    // features: clear + reinsert
    await sb.from("topstone_product_features").delete().eq("product_id", productId);
    if (validFeatures.length) {
      const { error: fErr } = await sb.from("topstone_product_features").insert(validFeatures.map((f, i) => ({
        product_id: productId, name: f.name.trim(), location: f.location.trim(), notes: f.notes.trim(), sort_order: i,
      })));
      if (fErr) throw fErr;
    }

    // files: existing removals already applied immediately via removeExistingProductFile();
    // here we only need to upload newly staged files.
    for (const file of productNewFiles) {
      const path = `${code}/${Date.now()}_${slugFile(file.name)}`;
      const url = await uploadFile(BUCKET_PRODUCTS, path, file);
      await sb.from("topstone_product_files").insert({
        product_id: productId, file_url: url, file_name: file.name, file_type: fileKind(file.name),
      });
    }
    toast(`${productFormParentId ? "Variant" : "Product"} ${code} saved ✓`);
    closeAllModals();
    await loadProducts();
  } catch (e) {
    toast("Error: " + e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save Product";
  }
}
async function openProductDetail(id) {
  const p = products.find(x => x.id === id);
  if (!p) return;
  const { data: zdata } = await sb.from("topstone_product_fabric_zones").select("*").eq("product_id", id).order("sort_order");
  const { data: mdata } = await sb.from("topstone_product_materials").select("*").eq("product_id", id).order("sort_order");
  const { data: ldata } = await sb.from("topstone_product_logos").select("*").eq("product_id", id).order("sort_order");
  const { data: fedata } = await sb.from("topstone_product_features").select("*").eq("product_id", id).order("sort_order");
  const { data: fdata } = await sb.from("topstone_product_files").select("*").eq("product_id", id);
  const typeLabel = (PRODUCT_TYPES.find(t => t.value === p.product_type) || {}).label || p.product_type;
  const variants = products.filter(x => x.parent_product_id === id);
  const parent = p.parent_product_id ? products.find(x => x.id === p.parent_product_id) : null;
  $("#modal-product-detail-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${esc(p.code)} <span style="color:var(--muted);font-weight:400">— ${esc(p.name || typeLabel)}</span></h2>
    <div class="row-meta">
      <span class="badge mid">${esc(typeLabel)}</span>
      ${p.gender ? `<span class="badge cat-bottoms">${esc(p.gender)}</span>` : ""}
      ${p.client_name ? `<span class="badge cat-tops">${esc(p.client_name)}</span>` : ""}
      ${p.stage_name ? `<span class="badge ${p.stage_is_final ? "premium" : "mid"}">${esc(p.stage_name)}</span>` : ""}
      ${parent ? `<span class="badge cat-others">Variant of ${esc(parent.code)}</span>` : ""}
    </div>
    <label style="margin-top:10px">Template (factory PSD pattern)</label>
    ${(() => {
      const tpl = p.template_id ? templates.find(x => x.id === p.template_id) : null;
      if (!tpl) return '<div class="small">No template assigned — edit this product to link one.</div>';
      return `<div class="pfz-item" style="cursor:pointer" onclick="closeAllModals();openTemplateDetail('${tpl.id}')">
        ${tpl.photo_url ? `<img src="${esc(tpl.photo_url)}">` : '<div style="width:44px;height:44px;background:#0b1219;border-radius:6px"></div>'}
        <div class="zn">${esc(tpl.factory_code)}</div>
        <div style="flex:1"><b>${esc(tpl.name || "—")}</b></div>
        ${tpl.psd_url ? '<span class="badge premium">PSD ✓</span>' : '<span class="badge review">No PSD</span>'}
      </div>`;
    })()}
    ${p.variant_label ? `<p class="small"><b>Difference from parent:</b> ${esc(p.variant_label)}</p>` : ""}
    ${p.description ? `<p class="small">${esc(p.description)}</p>` : ""}
    ${p.main_image_url ? `<div class="gallery"><img src="${esc(p.main_image_url)}" onclick="openImageLightbox('${esc(p.main_image_url)}')"></div>` : ""}
    <label>Zones (fabrics and pads)</label>
    <div class="pfz-list">
      ${(zdata || []).map(z => {
        if (z.item_type === "pad") {
          const pd = pads.find(x => x.id === z.pad_id);
          return `<div class="pfz-item">
            <div style="width:44px;height:44px;background:#0b1219;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:18px">🧵</div>
            <div class="zn">${esc(z.zone_name)}</div>
            <div style="flex:1"><b>${esc(z.pad_code_snapshot)}</b> ${pd ? "— " + esc(pd.name) : ""} <span class="badge mid">Pad</span>${z.notes ? `<div class="small">${esc(z.notes)}</div>` : ""}</div>
          </div>`;
        }
        const f = fabrics.find(x => x.id === z.fabric_id);
        const zColor = f && z.color_id ? (f.colors || []).find(c => c.id === z.color_id) : null;
        const zThumbUrl = (zColor && zColor.image_url) ? zColor.image_url : (f && f.images && f.images[0] ? f.images[0] : null);
        const zThumb = zThumbUrl
          ? `<img src="${esc(zThumbUrl)}" style="cursor:zoom-in" onclick="openImageLightbox('${esc(zThumbUrl)}')">`
          : (zColor && zColor.color_hex
            ? `<span class="swatch" style="width:44px;height:44px;border-radius:6px;background:${esc(zColor.color_hex)}"></span>`
            : '<div style="width:44px;height:44px;background:#0b1219;border-radius:6px"></div>');
        return `<div class="pfz-item">
          ${zThumb}
          <div class="zn">${esc(z.zone_name)}</div>
          <div style="flex:1"><b>${esc(z.fabric_code_snapshot)}</b> ${f ? "— " + esc(f.name) : ""}${z.color_name_snapshot ? ` · <span class="badge mid">${esc(z.color_name_snapshot)}${zColor && zColor.notes ? " — " + esc(zColor.notes) : ""}</span>` : ""}${z.notes ? `<div class="small">${esc(z.notes)}</div>` : ""}</div>
        </div>`;
      }).join("") || '<div class="small">No zones assigned.</div>'}
    </div>
    <label>Materials (bands, grippers, zippers)</label>
    <div class="pfz-list">
      ${(mdata || []).map(m => {
        const mat = m.material_id ? materials.find(x => x.id === m.material_id) : null;
        return `<div class="pfz-item" ${mat ? `style="cursor:pointer" onclick="closeAllModals();openMaterialDetail('${mat.id}')"` : ""}>
          ${mat && mat.image_url ? `<img src="${esc(mat.image_url)}" style="cursor:zoom-in" onclick="event.stopPropagation();openImageLightbox('${esc(mat.image_url)}')">` : '<div style="width:44px;height:44px;background:#0b1219;border-radius:6px"></div>'}
          <div class="zn">${esc(m.material_code_snapshot)}</div>
          <div style="flex:1"><b>${mat ? esc(mat.name) : "—"}</b>${mat ? ` <span class="badge mid">${esc(materialCategoryLabel(mat.category))}</span>` : ""}${m.notes ? `<div class="small">${esc(m.notes)}</div>` : ""}</div>
        </div>`;
      }).join("") || '<div class="small">No materials assigned.</div>'}
    </div>
    <label>Logos</label>
    <div class="pfz-list">
      ${(ldata || []).map(l => `<div class="pfz-item">
        ${l.artwork_url ? `<img src="${esc(l.artwork_url)}" style="cursor:zoom-in" onclick="openImageLightbox('${esc(l.artwork_url)}')">` : '<div style="width:44px;height:44px;background:#0b1219;border-radius:6px"></div>'}
        <div class="zn">${esc(l.location || "—")}</div>
        <div style="flex:1">${esc(l.size_text || "—")}${l.notes ? `<div class="small">${esc(l.notes)}</div>` : ""}</div>
      </div>`).join("") || '<div class="small">No logos added.</div>'}
    </div>
    <label>Accessories / features</label>
    <div class="pfz-list">
      ${(fedata || []).map(f => `<div class="pfz-item">
        <div class="zn">${esc(f.name)}</div>
        <div style="flex:1">${esc(f.location || "—")}${f.notes ? `<div class="small">${esc(f.notes)}</div>` : ""}</div>
      </div>`).join("") || '<div class="small">No accessories/features added.</div>'}
    </div>
    <label>Files</label>
    <div>${(fdata || []).map(f => `<span class="filepill">${fileIcon(f.file_type)} <a href="${esc(f.file_url)}" target="_blank">${esc(f.file_name)}</a></span>`).join("") || '<div class="small">No files.</div>'}</div>
    ${!p.parent_product_id ? `
    <label style="margin-top:14px">Variants (sub-codes)</label>
    <div class="pfz-list">
      ${variants.length ? variants.map(v => `<div class="pfz-item" style="cursor:pointer" onclick="closeAllModals();openProductDetail('${v.id}')">
        ${v.main_image_url ? `<img src="${esc(v.main_image_url)}" style="cursor:zoom-in" onclick="event.stopPropagation();openImageLightbox('${esc(v.main_image_url)}')">` : '<div style="width:44px;height:44px;background:#0b1219;border-radius:6px"></div>'}
        <div class="zn">${esc(v.code)}</div>
        <div style="flex:1"><b>${esc(v.name || "—")}</b>${v.variant_label ? `<div class="small">${esc(v.variant_label)}</div>` : ""}</div>
      </div>`).join("") : '<div class="small">No variants yet.</div>'}
    </div>
    <button class="btn small" onclick="closeAllModals();openProductForm(null, '${p.id}')">+ Add Variant</button>
    ` : ""}
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" onclick="closeAllModals();openProductForm('${p.id}')">Edit</button>
      <button class="btn" onclick="closeAllModals();openProductForm(null,null,'${p.id}')">⧉ Duplicate as new product</button>
      <button class="btn danger" onclick="deleteProduct('${p.id}')">Delete</button>
    </div>`;
  closeAllModals();
  $("#modal-product-detail").classList.add("show");
}
async function deleteProduct(id) {
  const p = products.find(x => x.id === id);
  if (!p) return;
  const variants = products.filter(x => x.parent_product_id === id);
  const confirmMsg = variants.length
    ? `Delete product ${p.code} and its ${variants.length} variant(s)?`
    : `Delete product ${p.code}?`;
  if (!confirm(confirmMsg)) return;
  const allIds = [id, ...variants.map(v => v.id)];
  for (const pid of allIds) {
    const { data: fdata } = await sb.from("topstone_product_files").select("*").eq("product_id", pid);
    for (const f of (fdata || [])) await removeStorageObject(BUCKET_PRODUCTS, f.file_url);
    const prod = products.find(x => x.id === pid);
    if (prod && prod.main_image_url) await removeStorageObject(BUCKET_PRODUCTS, prod.main_image_url);
    const { data: ldata } = await sb.from("topstone_product_logos").select("artwork_url").eq("product_id", pid);
    for (const l of (ldata || [])) if (l.artwork_url) await removeStorageObject(BUCKET_PRODUCTS, l.artwork_url);
  }
  const { error } = await sb.from("topstone_products").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  toast("Product deleted");
  closeAllModals();
  await loadProducts();
}

// =====================================================================
// ORDERS — once a template/variant has completed the design path (its
// design stage is flagged "Final"), pick it here to send to production:
// sizes, quantities, pricing and a production-status workflow all live
// on the order, separate from the design template itself.
// =====================================================================
let orders = [];
let orderItemRows = []; // [{product_id, code, size, quantity, gender, unit_price, note}]

async function loadOrders() {
  const body = $("#order-rows");
  if (body) body.innerHTML = '<tr><td colspan="7" class="empty">Loading orders…</td></tr>';
  const { data, error } = await sb.from("topstone_orders").select("*").order("created_at", { ascending: false });
  if (error) { toast("Error loading orders: " + error.message, true); return; }
  const { data: items } = await sb.from("topstone_order_items").select("order_id, quantity, unit_price");
  const totals = {}, unitCounts = {};
  (items || []).forEach(it => {
    totals[it.order_id] = (totals[it.order_id] || 0) + (it.quantity || 0) * (it.unit_price || 0);
    unitCounts[it.order_id] = (unitCounts[it.order_id] || 0) + (it.quantity || 0);
  });
  orders = (data || []).map(o => ({
    ...o,
    client_name: (clients.find(c => c.id === o.client_id) || {}).name || "",
    stage_name: (productionStages.find(s => s.id === o.production_stage_id) || {}).name || "",
    total: totals[o.id] || 0,
    units: unitCounts[o.id] || 0,
  }));
  renderOrders();
}
function renderOrders() {
  const el = $("#o-search");
  const q = (el ? el.value : "").toLowerCase();
  let rows = orders.filter(o => !q || (o.code + " " + o.client_name).toLowerCase().includes(q));
  const body = $("#order-rows");
  if (!body) return;
  if (!rows.length) { body.innerHTML = '<tr><td colspan="7" class="empty">No orders yet. Create the first one with "+ Create Order".</td></tr>'; return; }
  body.innerHTML = rows.map(o => `
    <tr style="cursor:pointer" onclick="openOrderDetail('${o.id}')">
      <td><b style="color:var(--accent2)">${esc(o.code)}</b></td>
      <td>${esc(o.client_name || "—")}</td>
      <td class="small">${fmtDate(o.order_date)}</td>
      <td>${o.stage_name ? `<span class="badge mid">${esc(o.stage_name)}</span>` : '<span class="small">—</span>'}</td>
      <td>${o.units}</td>
      <td>${money(o.total)}</td>
      <td onclick="event.stopPropagation()">
        <button class="btn small" onclick="openOrderForm('${o.id}')">Edit</button>
        <button class="btn danger small" onclick="deleteOrder('${o.id}')">Delete</button>
      </td>
    </tr>`).join("");
}
function openOrderForm(id) {
  const o = id ? orders.find(x => x.id === id) : null;
  orderItemRows = [];
  $("#modal-order-form-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${o ? "Edit Order" : "Create Order"}</h2>
    <div class="formgrid">
      <div><label>Client</label>
        <div style="display:flex;gap:6px">
          <select id="of-client" style="flex:1">
            <option value="">— no client —</option>
            ${clients.map(c => `<option value="${c.id}" ${o?.client_id === c.id ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
          </select>
          <button type="button" class="btn small" onclick="quickAddClient()">+ Client</button>
        </div>
      </div>
      <div><label>Order date</label><input type="date" id="of-date" value="${o ? o.order_date : new Date().toISOString().slice(0, 10)}"></div>
      <div><label>Production stage <a href="#" onclick="openProductionStageManager();return false" style="font-weight:400;font-size:11px;margin-left:8px">⚙ Manage stages</a></label>
        <select id="of-stage">
          <option value="">— none —</option>
          ${productionStages.map(s => `<option value="${s.id}" ${o?.production_stage_id === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}
        </select>
      </div>
      <div class="full"><label>Notes</label><textarea id="of-notes" rows="2">${o ? esc(o.notes) : ""}</textarea></div>
    </div>
    <label>Items</label>
    <div class="hint" style="margin:0 0 6px">Only products that have completed the design path (a design stage flagged "Final") can be added here.</div>
    <div class="pfz-list" id="of-items"></div>
    <button type="button" class="btn small" onclick="addOrderItemRow()">+ Add Item</button>
    <div style="display:flex;justify-content:flex-end;margin:10px 0;font-size:16px"><b>Total: <span id="of-total">$0.00</span></b></div>
    <div style="margin-top:10px;display:flex;gap:8px">
      <button class="btn primary" id="of-save-btn" onclick="saveOrder('${o ? o.id : ""}')">Save Order</button>
      <button class="btn" onclick="closeAllModals()">Cancel</button>
    </div>
    ${o ? `<div class="hint" style="margin-top:10px">Code: <b>${esc(o.code)}</b></div>` : `<div class="hint" style="margin-top:10px">The code is generated automatically on save.</div>`}
  `;
  closeAllModals();
  $("#modal-order-form").classList.add("show");
  if (id) {
    (async () => {
      const { data } = await sb.from("topstone_order_items").select("*").eq("order_id", id).order("sort_order");
      orderItemRows = (data || []).map(it => ({
        product_id: it.product_id, code: it.product_code_snapshot,
        size: it.size || "", quantity: it.quantity || 1, gender: it.gender || "",
        unit_price: it.unit_price ?? "", note: it.note || "",
      }));
      renderOrderItemRows();
    })();
  } else {
    addOrderItemRow();
  }
}
function renderOrderItemRows() {
  $("#of-items").innerHTML = orderItemRows.map((it, i) => `
    <div class="zone-row" style="grid-template-columns:1.5fr .7fr .7fr .9fr .9fr auto">
      <div class="autocomplete">
        <label style="margin:0 0 3px">Product (approved)</label>
        <input value="${it.code ? esc(it.code + " — " + ((products.find(p => p.id === it.product_id) || {}).name || "")) : ""}"
               placeholder="Search approved products…"
               oninput="orderProductAutocomplete(this, ${i})" onfocus="orderProductAutocomplete(this, ${i})">
        <div class="ac-list" id="oi-ac-list-${i}"></div>
      </div>
      <div><label style="margin:0 0 3px">Size</label>
        <select onchange="orderItemRows[${i}].size=this.value">
          <option value="">—</option>
          ${SIZE_OPTIONS.map(sz => `<option value="${sz}" ${it.size === sz ? "selected" : ""}>${sz}</option>`).join("")}
        </select>
      </div>
      <div><label style="margin:0 0 3px">Qty</label><input type="number" min="1" step="1" value="${it.quantity ?? 1}" oninput="orderItemRows[${i}].quantity=parseInt(this.value)||1;updateOrderFormTotal()"></div>
      <div><label style="margin:0 0 3px">Gender</label>
        <select onchange="orderItemRows[${i}].gender=this.value">
          <option value="">—</option>
          ${GENDER_OPTIONS.map(g => `<option value="${g}" ${it.gender === g ? "selected" : ""}>${g}</option>`).join("")}
        </select>
      </div>
      <div><label style="margin:0 0 3px">Unit price</label><input type="number" min="0" step="0.01" value="${it.unit_price ?? ""}" oninput="orderItemRows[${i}].unit_price=this.value;updateOrderFormTotal()"></div>
      <button type="button" class="btn danger small" onclick="removeOrderItemRow(${i})">×</button>
    </div>`).join("") || '<div class="small">No items added.</div>';
  updateOrderFormTotal();
}
function addOrderItemRow() {
  orderItemRows.push({ product_id: null, code: "", size: "", quantity: 1, gender: "", unit_price: "", note: "" });
  renderOrderItemRows();
}
function removeOrderItemRow(i) { orderItemRows.splice(i, 1); renderOrderItemRows(); }
function orderProductAutocomplete(input, i) {
  const q = input.value.toLowerCase();
  const list = $("#oi-ac-list-" + i);
  const approved = approvedProductOptions();
  const matches = approved.filter(x => !q || (x.code + " " + x.name).toLowerCase().includes(q)).slice(0, 30);
  list.innerHTML = matches.map(x => `<div class="ac-item" onmousedown="selectOrderItemProduct(${i}, '${x.id}')">${esc(x.code)} — ${esc(x.name || "")}</div>`).join("") || '<div class="ac-item">No approved products found</div>';
  list.classList.add("show");
  input.onblur = () => setTimeout(() => list.classList.remove("show"), 200);
}
function selectOrderItemProduct(i, productId) {
  const p = products.find(x => x.id === productId);
  if (!p) return;
  orderItemRows[i].product_id = p.id;
  orderItemRows[i].code = p.code;
  renderOrderItemRows();
}
function updateOrderFormTotal() {
  const total = orderItemRows.reduce((s, it) => s + (it.quantity || 0) * (parseFloat(it.unit_price) || 0), 0);
  const el = $("#of-total");
  if (el) el.textContent = money(total);
}
async function saveOrder(id) {
  const btn = $("#of-save-btn"); btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving…';
  try {
    const validItems = orderItemRows.filter(it => it.product_id && it.quantity > 0);
    const payload = {
      client_id: $("#of-client").value || null,
      order_date: $("#of-date").value || new Date().toISOString().slice(0, 10),
      production_stage_id: $("#of-stage").value || null,
      notes: $("#of-notes").value.trim(),
    };
    let orderId = id, code;
    if (id) {
      const { error } = await sb.from("topstone_orders").update(payload).eq("id", id);
      if (error) throw error;
      code = orders.find(o => o.id === id).code;
    } else {
      const { data: codeData, error: codeErr } = await sb.rpc("topstone_next_order_code");
      if (codeErr) throw codeErr;
      code = codeData;
      const { data, error } = await sb.from("topstone_orders").insert({ ...payload, code }).select().single();
      if (error) throw error;
      orderId = data.id;
    }
    await sb.from("topstone_order_items").delete().eq("order_id", orderId);
    if (validItems.length) {
      const { error: iErr } = await sb.from("topstone_order_items").insert(validItems.map((it, i) => ({
        order_id: orderId, product_id: it.product_id, product_code_snapshot: it.code,
        size: it.size || "", quantity: it.quantity || 1, gender: it.gender || "",
        unit_price: it.unit_price !== "" ? parseFloat(it.unit_price) : null,
        note: (it.note || "").trim(), sort_order: i,
      })));
      if (iErr) throw iErr;
    }
    toast(`Order ${code} saved ✓`);
    closeAllModals();
    await loadOrders();
  } catch (e) {
    toast("Error: " + e.message, true);
  } finally {
    btn.disabled = false; btn.textContent = "Save Order";
  }
}
async function openOrderDetail(id) {
  const o = orders.find(x => x.id === id);
  if (!o) return;
  const { data: items } = await sb.from("topstone_order_items").select("*").eq("order_id", id).order("sort_order");
  const total = (items || []).reduce((s, it) => s + (it.quantity || 0) * (it.unit_price || 0), 0);
  $("#modal-order-detail-body").innerHTML = `
    <button class="close" onclick="closeAllModals()">×</button>
    <h2>${esc(o.code)} <span style="color:var(--muted);font-weight:400">— ${esc(o.client_name || "No client")}</span></h2>
    <div class="row-meta">
      ${o.stage_name ? `<span class="badge mid">${esc(o.stage_name)}</span>` : ""}
      <span class="small">${fmtDate(o.order_date)}</span>
    </div>
    ${o.notes ? `<p class="small">${esc(o.notes)}</p>` : ""}
    <div class="table-wrap" style="margin-bottom:10px">
      <table>
        <thead><tr><th>Product</th><th>Size</th><th>Gender</th><th>Qty</th><th>Unit price</th><th>Subtotal</th></tr></thead>
        <tbody>
          ${(items || []).length ? (items || []).map(it => `<tr>
            <td><b>${esc(it.product_code_snapshot)}</b></td>
            <td>${esc(it.size || "—")}</td>
            <td>${esc(it.gender || "—")}</td>
            <td>${it.quantity}</td>
            <td>${it.unit_price != null ? money(it.unit_price) : "—"}</td>
            <td>${money((it.quantity || 0) * (it.unit_price || 0))}</td>
          </tr>`).join("") : '<tr><td colspan="6" class="empty">No items.</td></tr>'}
        </tbody>
      </table>
    </div>
    <div style="display:flex;justify-content:flex-end;font-size:16px;margin-bottom:10px"><b>Total: ${money(total)}</b></div>
    <div style="display:flex;gap:8px;margin-top:16px">
      <button class="btn primary" onclick="closeAllModals();openOrderForm('${o.id}')">Edit</button>
      <button class="btn small" onclick="exportOrderDetailXLS('${o.id}')">⬇ Download XLS</button>
      <button class="btn danger" onclick="deleteOrder('${o.id}')">Delete</button>
    </div>`;
  closeAllModals();
  $("#modal-order-detail").classList.add("show");
}
async function exportOrderDetailXLS(id) {
  const o = orders.find(x => x.id === id);
  if (!o) return;
  const { data: items } = await sb.from("topstone_order_items").select("*").eq("order_id", id).order("sort_order");
  const c = companyProfile || {};
  const aoa = [];
  aoa.push([c.company_name || "(no company name — set it up in 'Company Info')"]);
  if (c.tax_id) aoa.push(["RFC / Tax ID:", c.tax_id]);
  if (c.address) aoa.push(["Address:", c.address]);
  if (c.phone) aoa.push(["Phone:", c.phone]);
  if (c.email) aoa.push(["Email:", c.email]);
  if (c.contact_name) aoa.push(["Contact:", c.contact_name]);
  aoa.push(["Order:", o.code]);
  aoa.push(["Client:", o.client_name || ""]);
  aoa.push(["Order date:", o.order_date]);
  aoa.push([]);
  aoa.push(["Product", "Size", "Gender", "Unit Price", "Quantity", "Note", "Subtotal"]);
  let total = 0, units = 0;
  (items || []).forEach(it => {
    const subtotal = (it.quantity || 0) * (it.unit_price || 0);
    total += subtotal; units += (it.quantity || 0);
    aoa.push([it.product_code_snapshot, it.size, it.gender, it.unit_price || 0, it.quantity, it.note, subtotal]);
  });
  aoa.push([]);
  aoa.push(["", "", "", "Total units:", units, "", ""]);
  aoa.push(["", "", "", "TOTAL:", "", "", total]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 16 }, { wch: 8 }, { wch: 10 }, { wch: 12 }, { wch: 10 }, { wch: 24 }, { wch: 12 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Order");
  XLSX.writeFile(wb, `order_${o.code}.xlsx`);
  toast("XLS generated ✓");
}
async function deleteOrder(id) {
  const o = orders.find(x => x.id === id);
  if (!o) return;
  if (!confirm(`Delete order ${o.code}?`)) return;
  const { error } = await sb.from("topstone_orders").delete().eq("id", id);
  if (error) { toast("Error: " + error.message, true); return; }
  toast("Order deleted");
  closeAllModals();
  await loadOrders();
}

// ---------- boot ----------
(async function init() {
  await loadFabricFunctions();
  await loadDesignStages();
  await loadProductionStages();
  await loadPads();
  await loadEyewear();
  await loadCompanyProfile();
  await loadClients();
  await loadFabrics();
  await loadTemplates();
  await loadMaterials();
  await loadProducts();
  await loadOrders();
})();
