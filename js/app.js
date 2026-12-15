// =====================================================================
// HEMS web – giai doan 5
// Dang nhap Supabase -> doc cau hinh MQTT tu bang web_settings -> noi EMQX qua WSS.
// So do truc tiep + dieu khien: MQTT.  Lich su, tien dien, canh bao: Supabase.
// Moi du lieu tu ngoai dua len giao dien bang textContent (khong dung innerHTML).
// =====================================================================
(() => {
  "use strict";

  const CFG = window.HEMS_CONFIG || {};
  const LOADS = [
    { id: 1, name: "Đèn" },
    { id: 2, name: "Ổ cắm 1" },
    { id: 3, name: "Ổ cắm 2" },
  ];
  const CONFIG_DEFAULTS = {
    power_limit: 1000, imax: 9, vmin: 180, vmax: 250, hold_s: 10, light_thr: 30, light_timeout_s: 30,
  };
  const ALERT_NAMES = {
    OVER_POWER: ["Quá công suất", "red"], OVER_VOLTAGE: ["Quá áp", "red"], UNDER_VOLTAGE: ["Sụt áp", "red"],
    OVER_CURRENT: ["Quá dòng", "red"], INTRUSION: ["Đột nhập", "red"], PZEM_ERROR: ["Lỗi PZEM", "amber"],
    BLOCKED: ["Bị chặn", "amber"], UNKNOWN_CARD: ["Thẻ lạ", "amber"], CARD_FULL: ["Đầy thẻ", "amber"],
    CARD_EXISTS: ["Thẻ đã có", ""], CARD_ADDED: ["Thêm thẻ", "green"], CARD_REMOVED: ["Xóa thẻ", ""],
    AWAY: ["Vắng nhà", ""], HOME: ["Về nhà", "green"], OFFLINE: ["Mất kết nối", "red"], ONLINE: ["Kết nối lại", "green"],
  };

  const $ = (id) => document.getElementById(id);
  const nf = (d) => new Intl.NumberFormat("vi-VN", { maximumFractionDigits: d, minimumFractionDigits: d });
  const vnd = (x) => new Intl.NumberFormat("vi-VN").format(Math.round(x)) + " đ";
  const todayVN = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const timeVN = (d) => new Date(d).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });

  // ---------------- Trang thai ----------------
  const st = {
    relay: {}, pending: {}, mode: null, presence: null, status: null,
    lastEnergyAt: 0, lastEspMsgAt: 0, online: null, chart: null, chartKind: "power",
    alerts: [], mqtt: null, refreshTimer: null, tickTimer: null,
  };

  function toast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), 2600);
  }
  function banner(msg) {
    $("banner").textContent = msg || "";
    $("banner").classList.toggle("hidden", !msg);
  }

  // ---------------- Kiem tra cau hinh ----------------
  if (!CFG.SUPABASE_URL || CFG.SUPABASE_URL.includes("<") || !CFG.SUPABASE_ANON_KEY || CFG.SUPABASE_ANON_KEY.includes("<")) {
    document.body.textContent = "Chưa điền SUPABASE_URL và SUPABASE_ANON_KEY trong config.js.";
    return;
  }
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);

  // ================= Dang nhap =================
  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("loginErr").textContent = "";
    const btn = e.submitter;
    btn.disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email: $("email").value.trim(), password: $("password").value });
    btn.disabled = false;
    if (error) $("loginErr").textContent = "Sai email hoặc mật khẩu.";
  });
  $("btnLogout").addEventListener("click", () => sb.auth.signOut());

  let started = false;
  sb.auth.onAuthStateChange((_ev, session) => {
    // goi qua setTimeout: tranh treo khi goi Supabase ngay trong callback dang nhap
    if (session && !started) { started = true; setTimeout(() => startApp(session), 0); }
    if (!session) stopApp();
  });

  function stopApp() {
    started = false;
    if (st.mqtt) { st.mqtt.end(true); st.mqtt = null; }
    clearInterval(st.refreshTimer);
    clearInterval(st.tickTimer);
    $("app").classList.add("hidden");
    $("login").classList.remove("hidden");
    $("password").value = "";
  }

  async function startApp(session) {
    started = true;
    if (st.mqtt) return;
    $("login").classList.add("hidden");
    $("app").classList.remove("hidden");
    $("userEmail").textContent = session.user.email || "";
    buildLoads();
    fillConfigForm();
    await connectMqtt();
    refreshDb();
    st.refreshTimer = setInterval(refreshDb, 60000);
    st.tickTimer = setInterval(tick, 1000);
  }

  // ================= MQTT =================
  async function connectMqtt() {
    // Mat khau MQTT cua web nam trong database, chi nguoi da dang nhap doc duoc
    const { data, error } = await sb.from("web_settings").select("key,value");
    if (error || !data) { banner("Không đọc được cài đặt MQTT từ database (bảng web_settings)."); return; }
    const s = Object.fromEntries(data.map((r) => [r.key, r.value]));
    if (!s.mqtt_url || s.mqtt_url.includes("<") || !s.mqtt_pass || s.mqtt_pass.startsWith("DIEN_")) {
      banner("Chưa điền mqtt_url / mqtt_pass trong bảng web_settings (Supabase → Table Editor).");
      return;
    }
    const c = window.mqtt.connect(s.mqtt_url, {
      username: s.mqtt_user, password: s.mqtt_pass,
      clientId: "hems-web-" + Math.random().toString(16).slice(2, 10),
      reconnectPeriod: 3000, connectTimeout: 10000, clean: true,
    });
    st.mqtt = c;
    c.on("connect", () => {
      setPill("pillMqtt", "MQTT: đã kết nối", "ok");
      banner("");
      c.subscribe("hems/#");
      c.publish("hems/cmd", "SYNC");          // hoi ESP32 trang thai that
    });
    c.on("reconnect", () => setPill("pillMqtt", "MQTT: đang nối lại…", ""));
    c.on("offline", () => setPill("pillMqtt", "MQTT: mất kết nối", "bad"));
    c.on("error", (err) => {
      setPill("pillMqtt", "MQTT: lỗi", "bad");
      if (/auth|Not authorized|Bad user/i.test(String(err && err.message))) {
        banner("EMQX từ chối tài khoản hems-web. Kiểm tra mqtt_user / mqtt_pass trong web_settings.");
        c.end(true);
      }
    });
    c.on("message", onMessage);
  }

  function send(topic, msg) {
    if (!st.mqtt || !st.mqtt.connected) { toast("Chưa kết nối MQTT"); return false; }
    st.mqtt.publish(topic, msg);
    return true;
  }

  function setPill(id, text, cls) {
    const p = $(id);
    p.textContent = text;
    p.className = "pill" + (cls ? " " + cls : "");
  }

  function parse(s) { try { return JSON.parse(s); } catch { return null; } }

  function onMessage(topic, buf) {
    const msg = buf.toString();
    if (topic !== "hems/online" && !topic.endsWith("/set") && topic !== "hems/cmd" && topic !== "hems/config") st.lastEspMsgAt = Date.now();

    const m = topic.match(/^hems\/relay\/(\d)\/state$/);
    if (m) { setRelayUI(+m[1], msg === "ON"); return; }

    switch (topic) {
      case "hems/energy": showEnergy(parse(msg)); break;
      case "hems/sensors": showSensors(parse(msg)); break;
      case "hems/status": showStatus(parse(msg)); break;
      case "hems/mode": st.mode = msg; segSet("segMode", msg); break;
      case "hems/presence": st.presence = msg; segSet("segPresence", msg); break;
      case "hems/online": st.online = msg === "online"; break;
      case "hems/alert": { const a = parse(msg); if (a) addAlert({ ts: new Date().toISOString(), type: a.type, message: a.msg, value: a.value }, true); break; }
      case "hems/cards": showCards(parse(msg)); break;
      case "hems/enroll": $("enrollMsg").classList.toggle("hidden", msg !== "ON"); break;
      case "hems/rfid": { const r = parse(msg); if (r) $("lastSwipe").textContent = `Quẹt gần nhất: ${r.uid} – ${r.ok ? "hợp lệ" : "không hợp lệ"} (${timeVN(Date.now())})`; break; }
      case "hems/ota": showOta(parse(msg)); break;
    }
  }

  // ================= Do dien =================
  function showEnergy(d) {
    if (!d) return;
    st.lastEnergyAt = Date.now();
    $("mV").textContent = nf(1).format(d.voltage);
    $("mI").textContent = nf(3).format(d.current);
    $("mP").textContent = nf(1).format(d.power);
    $("mE").textContent = nf(3).format(d.energy);
    $("mPF").textContent = nf(2).format(d.pf);
    $("mF").textContent = nf(1).format(d.frequency);
  }

  function tick() {
    // Tuoi so do
    if (st.lastEnergyAt) {
      const s = Math.round((Date.now() - st.lastEnergyAt) / 1000);
      $("energyAge").textContent = s < 15 ? "· vừa cập nhật" : `· ${s} giây trước`;
    } else {
      $("energyAge").textContent = "· chưa có số đo (PZEM cần điện 220V)";
    }
    // ESP32 online: co LWT "offline" hoac im lang qua 150 s (status gui moi 60 s)
    const silent = !st.lastEspMsgAt || Date.now() - st.lastEspMsgAt > 150000;
    if (st.online === false || (st.mqtt && st.mqtt.connected && silent && st.lastEspMsgAt)) setPill("pillEsp", "ESP32: offline", "bad");
    else if (st.lastEspMsgAt) setPill("pillEsp", "ESP32: online", "ok");
    else setPill("pillEsp", "ESP32: ?", "");
  }

  // ================= Dieu khien =================
  function buildLoads() {
    const box = $("loads");
    box.textContent = "";
    for (const l of LOADS) {
      const row = document.createElement("div");
      row.className = "load";
      const name = document.createElement("span");
      name.textContent = l.name;
      const state = document.createElement("span");
      state.className = "state";
      state.id = "rs" + l.id;
      name.appendChild(state);
      const sw = document.createElement("button");
      sw.className = "switch";
      sw.id = "sw" + l.id;
      sw.setAttribute("aria-label", "Bật/tắt " + l.name);
      sw.addEventListener("click", () => {
        const want = !st.relay[l.id];
        if (send(`hems/relay/${l.id}/set`, want ? "ON" : "OFF")) {
          sw.classList.add("pending");
          clearTimeout(st.pending[l.id]);
          st.pending[l.id] = setTimeout(() => { sw.classList.remove("pending"); toast("ESP32 chưa xác nhận lệnh"); }, 5000);
        }
      });
      row.append(name, sw);
      box.appendChild(row);
    }
  }

  function setRelayUI(id, on) {
    st.relay[id] = on;
    const sw = $("sw" + id);
    if (!sw) return;
    sw.classList.toggle("on", on);
    sw.classList.remove("pending");
    clearTimeout(st.pending[id]);
    $("rs" + id).textContent = on ? "đang bật" : "đang tắt";
  }

  function segSet(id, v) {
    for (const b of $(id).querySelectorAll("button")) b.classList.toggle("on", b.dataset.v === v);
  }
  $("segMode").addEventListener("click", (e) => { const v = e.target.dataset.v; if (v && v !== st.mode) send("hems/mode/set", v); });
  $("segPresence").addEventListener("click", (e) => { const v = e.target.dataset.v; if (v && v !== st.presence) send("hems/presence/set", v); });
  $("btnResetProtect").addEventListener("click", () => send("hems/cmd", "RESET_PROTECT"));
  $("btnBuzz").addEventListener("click", () => send("hems/cmd", "BUZZER_TEST"));
  $("btnSync").addEventListener("click", () => { if (send("hems/cmd", "SYNC")) toast("Đã yêu cầu ESP32 gửi lại trạng thái"); refreshDb(); });

  // ================= Cam bien =================
  function showSensors(d) {
    if (!d) return;
    $("sLight").textContent = d.light + " %";
    $("sLightBar").style.width = Math.max(0, Math.min(100, d.light)) + "%";
    $("sDark").textContent = d.dark ? "Tối" : "Sáng";
    $("sMotion").textContent = d.motion ? "Có người" : "Không";
    $("sIdle").textContent = d.idle_s > 0 ? fmtDur(d.idle_s) : "–";
    $("pirWarm").classList.toggle("hidden", d.pir_ready !== false);
    if (d.presence) { st.presence = d.presence; segSet("segPresence", d.presence); }
  }

  // ================= Trang thai thiet bi =================
  function showStatus(d) {
    if (!d) return;
    st.status = d;
    if (d.mode) { st.mode = d.mode; segSet("segMode", d.mode); }
    if (d.presence) { st.presence = d.presence; segSet("segPresence", d.presence); }
    $("protectBox").classList.toggle("hidden", !d.protect);
    $("protectReason").textContent = d.reason || "";
    $("shedInfo").textContent = d.shed ? "Đã cắt bớt tải do quá công suất: " + d.shed : "";
    if (d.fw) $("dFw").textContent = d.fw;
    if (st.otaWaiting && d.fw) {
      st.otaWaiting = false;
      $("otaMsg").textContent = d.fw !== st.otaFrom ? `Đã lên phiên bản ${d.fw}.` : `ESP32 đã khởi động lại nhưng vẫn báo ${d.fw}. Đã tăng FW_VERSION trước khi xuất file chưa?`;
      toast("ESP32 đang chạy firmware " + d.fw);
    }
    if (d.rssi !== undefined) $("dRssi").textContent = `${d.rssi} dBm (${d.rssi > -60 ? "tốt" : d.rssi > -75 ? "được" : "yếu"})`;
    if (d.heap !== undefined) $("dHeap").textContent = nf(0).format(d.heap / 1024) + " KB";
    if (d.uptime_s !== undefined) $("dUptime").textContent = fmtDur(d.uptime_s);
    if (d.backlog !== undefined) $("dBacklog").textContent = d.backlog + " dòng" + (d.time_ok === false ? " (chưa có giờ)" : "");
  }

  function fmtDur(s) {
    s = Math.floor(s);
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
    if (d) return `${d} ngày ${h} giờ`;
    if (h) return `${h} giờ ${m} phút`;
    if (m) return `${m} phút ${s % 60} giây`;
    return `${s} giây`;
  }

  // ================= Canh bao =================
  function addAlert(a, live) {
    st.alerts.unshift(a);
    st.alerts = st.alerts.slice(0, 30);
    renderAlerts();
    if (live) {
      const n = ALERT_NAMES[a.type];
      if (n && n[1] === "red") toast("Cảnh báo: " + n[0]);
    }
  }
  function renderAlerts() {
    const ul = $("alerts");
    ul.textContent = "";
    if (!st.alerts.length) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "Chưa có cảnh báo.";
      ul.appendChild(li);
      return;
    }
    for (const a of st.alerts) {
      const li = document.createElement("li");
      const left = document.createElement("span");
      const tag = document.createElement("span");
      const n = ALERT_NAMES[a.type] || [a.type, ""];
      tag.className = "tag " + n[1];
      tag.textContent = n[0];
      const txt = document.createElement("span");
      txt.textContent = a.message || "";
      left.append(tag, txt);
      const t = document.createElement("span");
      t.className = "t";
      t.textContent = timeVN(a.ts);
      li.append(left, t);
      ul.appendChild(li);
    }
  }

  // ================= The RFID =================
  function showCards(d) {
    if (!d) return;
    const ul = $("cards");
    ul.textContent = "";
    const list = d.stored || [];
    if (!list.length) {
      const li = document.createElement("li");
      li.className = "muted";
      li.textContent = "Chưa có thẻ nào được thêm.";
      ul.appendChild(li);
    }
    for (const uid of list) {
      const li = document.createElement("li");
      const s = document.createElement("span");
      s.className = "uid";
      s.textContent = uid;
      const b = document.createElement("button");
      b.className = "btn ghost small";
      b.textContent = "Xóa";
      b.addEventListener("click", () => { if (confirm("Xóa thẻ " + uid + "?")) send("hems/cmd", "CARD_DEL:" + uid); });
      li.append(s, b);
      ul.appendChild(li);
    }
    $("cardInfo").textContent = `${list.length}/${d.max} thẻ đã lưu` + (d.fixed ? ` · ${d.fixed} thẻ cố định trong code` : "");
  }
  $("btnCardAdd").addEventListener("click", () => send("hems/cmd", "CARD_ADD"));
  $("btnCardCancel").addEventListener("click", () => send("hems/cmd", "CARD_CANCEL"));
  $("btnCardClear").addEventListener("click", () => { if (confirm("Xóa TẤT CẢ thẻ đã thêm?")) send("hems/cmd", "CARD_CLEAR"); });

  // ================= Cau hinh =================
  function fillConfigForm() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem("hems_cfg") || "{}"); } catch { saved = {}; }
    const f = $("cfgForm");
    for (const [k, v] of Object.entries(CONFIG_DEFAULTS)) f.elements[k].value = saved[k] ?? v;
    $("cfgMsg").textContent = saved._at ? "Lần gửi gần nhất từ trình duyệt này: " + timeVN(saved._at) : "Giá trị mặc định của firmware.";
  }
  $("cfgForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const f = e.target;
    const out = {};
    for (const k of Object.keys(CONFIG_DEFAULTS)) {
      const v = Number(f.elements[k].value);
      if (!Number.isFinite(v)) { toast("Giá trị không hợp lệ: " + k); return; }
      out[k] = ["hold_s", "light_thr", "light_timeout_s"].includes(k) ? Math.round(v) : v;
    }
    if (out.vmin >= out.vmax) { toast("Điện áp thấp nhất phải nhỏ hơn cao nhất"); return; }
    if (send("hems/config", JSON.stringify(out))) {
      try { localStorage.setItem("hems_cfg", JSON.stringify({ ...out, _at: Date.now() })); } catch { /* bo qua */ }
      $("cfgMsg").textContent = "Đã gửi lúc " + timeVN(Date.now()) + ". ESP32 lưu vào flash.";
      toast("Đã gửi cấu hình");
    }
  });

  // ================= OTA =================
  // Web tu lam tat ca, khong can Edge Function:
  //  1. Xin link tai tam 10 phut tu kho "firmware" (private) - chi nguoi da dang nhap duoc phep
  //  2. Tai file ve trinh duyet, tinh MD5 + kich thuoc
  //  3. Gui "OTA:<link>|<md5>" vao hems/cmd (KHONG retain)
  // ESP32 tu kiem tra: link phai thuoc kho firmware cua project nay va MD5 phai khop.
  const APP_PARTITION_MAX = 1966080;           // Minimal SPIFFS: 1,9 MB cho moi vung chuong trinh

  // MD5 cho ArrayBuffer (trinh duyet khong co san MD5 trong crypto.subtle)
  function md5(buf) {
    const K = new Uint32Array(64), S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
    const src = new Uint8Array(buf), n = src.length;
    const total = (((n + 8) >>> 6) + 1) << 6;
    const m = new Uint8Array(total);
    m.set(src);
    m[n] = 0x80;
    const dv = new DataView(m.buffer);
    dv.setUint32(total - 8, (n * 8) >>> 0, true);
    dv.setUint32(total - 4, Math.floor(n / 536870912) >>> 0, true);
    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    const M = new Uint32Array(16);
    for (let off = 0; off < total; off += 64) {
      for (let j = 0; j < 16; j++) M[j] = dv.getUint32(off + j * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, g;
        if (i < 16) { F = (B & C) | (~B & D); g = i; }
        else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
        else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
        else { F = C ^ (B | ~D); g = (7 * i) & 15; }
        F = (F + A + K[i] + M[g]) >>> 0;
        A = D; D = C; C = B;
        B = (B + ((F << S[i]) | (F >>> (32 - S[i])))) >>> 0;
      }
      a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
    }
    const out = new DataView(new ArrayBuffer(16));
    [a0, b0, c0, d0].forEach((v, i) => out.setUint32(i * 4, v, true));
    return Array.from(new Uint8Array(out.buffer), (x) => x.toString(16).padStart(2, "0")).join("");
  }

  $("otaForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const file = $("otaFile").value.trim();
    if (!st.mqtt || !st.mqtt.connected) { toast("Chưa kết nối MQTT"); return; }
    if (!confirm(`Cập nhật ESP32 bằng file ${file}?\nTrong lúc cập nhật, tải và cảm biến tạm dừng khoảng 30 giây.`)) return;
    const btn = e.submitter;
    btn.disabled = true;
    $("otaBox").classList.remove("hidden");
    $("otaBar").style.width = "0%";
    try {
      $("otaMsg").textContent = "Đang tạo link tải…";
      const { data, error } = await sb.storage.from("firmware").createSignedUrl(file, 600);
      if (error || !data) throw new Error(/not.?found/i.test(error && error.message) ? "Không có file " + file + " trong kho firmware" : (error && error.message) || "không tạo được link");
      const url = data.signedUrl;

      $("otaMsg").textContent = "Đang kiểm tra file…";
      const r = await fetch(url);
      if (!r.ok) throw new Error("Tải file lỗi HTTP " + r.status);
      const buf = await r.arrayBuffer();
      if (buf.byteLength < 100000) throw new Error("File quá nhỏ, không phải firmware");
      if (buf.byteLength > APP_PARTITION_MAX) throw new Error("File lớn hơn vùng chương trình 1,9 MB");
      if (new Uint8Array(buf)[0] !== 0xE9) throw new Error("File không phải firmware ESP32 (.bin xuất từ Arduino)");
      const sum = md5(buf);

      st.mqtt.publish("hems/cmd", `OTA:${url}|${sum}`, { qos: 0, retain: false });
      st.otaFrom = st.status && st.status.fw;
      $("otaMsg").textContent = `Đã gửi lệnh (${nf(0).format(buf.byteLength / 1024)} KB, MD5 ${sum.slice(0, 8)}…). Chờ ESP32 tải…`;
    } catch (err) {
      $("otaMsg").textContent = "Lỗi: " + err.message;
    } finally {
      btn.disabled = false;
    }
  });

  function showOta(d) {
    if (!d) return;
    $("otaBox").classList.remove("hidden");
    if (d.state === "PROGRESS") {
      $("otaBar").style.width = parseInt(d.detail, 10) + "%";
      $("otaMsg").textContent = "Đang tải " + d.detail;
    } else if (d.state === "START") {
      $("otaMsg").textContent = "ESP32 bắt đầu tải firmware…";
    } else if (d.state === "OK") {
      $("otaBar").style.width = "100%";
      $("otaMsg").textContent = "Xong, ESP32 đang khởi động lại. Phiên bản mới sẽ hiện sau khoảng 20 giây.";
      st.otaWaiting = true;
    } else if (d.state === "FAIL") {
      $("otaMsg").textContent = "Cập nhật lỗi, ESP32 vẫn chạy bản cũ: " + d.detail;
    }
  }

  // ================= Supabase: tien dien, lich su =================
  async function refreshDb() {
    const today = todayVN();
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const [fc, daily, alerts, dev, pw] = await Promise.all([
      sb.from("month_forecast").select("*").maybeSingle(),
      sb.from("daily_energy").select("ngay,kwh").order("ngay", { ascending: false }).limit(30),
      sb.from("alerts").select("ts,type,message,value").order("ts", { ascending: false }).limit(20),
      sb.from("device_status").select("last_seen").eq("id", 1).maybeSingle(),
      sb.from("readings").select("ts,power").gte("ts", since).order("ts").limit(2000),
    ]);

    if (fc.data) {
      const f = fc.data;
      $("monthKwh").textContent = nf(2).format(f.kwh_den_nay) + " kWh";
      $("monthVnd").textContent = " · " + vnd(f.tien_den_nay_co_vat);
      $("fcVnd").textContent = vnd(f.tien_du_bao_co_vat);
      $("fcKwh").textContent = " · " + nf(1).format(f.kwh_du_bao) + " kWh";
    }
    if (daily.data) {
      const t = daily.data.find((r) => r.ngay === today);
      $("todayKwh").textContent = nf(3).format(t ? t.kwh : 0) + " kWh";
      st.daily = daily.data.slice().reverse();
    }
    if (alerts.data && !st.alertsLoaded) {
      st.alertsLoaded = true;
      st.alerts = alerts.data.concat(st.alerts).sort((a, b) => new Date(b.ts) - new Date(a.ts)).slice(0, 30);
      renderAlerts();
    }
    if (dev.data && dev.data.last_seen) $("dSeen").textContent = timeVN(dev.data.last_seen);
    if (pw.data) st.power = pw.data;
    if (fc.error || daily.error) banner("Không đọc được dữ liệu lịch sử. Đã chạy file SQL ở bước 2 chưa?");
    drawChart();
  }

  $("segChart").addEventListener("click", (e) => {
    const v = e.target.dataset.v;
    if (!v) return;
    st.chartKind = v;
    segSet("segChart", v);
    drawChart();
  });

  function drawChart() {
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue("--accent").trim();
    const muted = css.getPropertyValue("--muted").trim();
    const line = css.getPropertyValue("--line").trim();
    let labels = [], values = [], type = "line", unit = "W";
    if (st.chartKind === "power") {
      const rows = st.power || [];
      labels = rows.map((r) => new Date(r.ts).toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" }));
      values = rows.map((r) => r.power);
    } else {
      const rows = st.daily || [];
      labels = rows.map((r) => r.ngay.slice(8, 10) + "/" + r.ngay.slice(5, 7));
      values = rows.map((r) => Number(r.kwh));
      type = "bar";
      unit = "kWh";
    }
    $("chartEmpty").classList.toggle("hidden", values.length > 0);
    if (st.chart) st.chart.destroy();
    st.chart = new Chart($("chart"), {
      type,
      data: { labels, datasets: [{ data: values, borderColor: accent, backgroundColor: type === "bar" ? accent : accent + "22",
        fill: type === "line", pointRadius: 0, borderWidth: 2, tension: 0.25, borderRadius: 4 }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${nf(unit === "W" ? 1 : 3).format(c.parsed.y)} ${unit}` } } },
        scales: {
          x: { ticks: { color: muted, maxTicksLimit: 8, maxRotation: 0 }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: muted }, grid: { color: line }, title: { display: true, text: unit, color: muted } },
        },
      },
    });
  }

  // ================= Khoi dong =================
  sb.auth.getSession().then(({ data }) => {
    if (data.session) { if (!started) { started = true; startApp(data.session); } }
    else $("login").classList.remove("hidden");
  });
})();
