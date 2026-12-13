(function(){
  let token = localStorage.getItem("washgo:adminToken");
  let currentPage = "dashboard";
  let servicesCache = [];
  let sortColumn = "createdAt";
  let sortDirection = "desc";
  let bookingsCurrentPage = 1;
  const bookingsLimit = 15;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const money = value => "Rs " + Number(value || 0).toLocaleString("en-IN");

  async function api(path, opt = {}) {
    opt.headers = { ...(opt.headers || {}), ...(token ? { Authorization: "Bearer " + token } : {}) };
    const r = await fetch(path, opt);
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) {
      logout();
      throw new Error("Session expired. Please sign in again.");
    }
    if (!r.ok) throw new Error(d.error || "Request failed");
    return d;
  }

  document.addEventListener("DOMContentLoaded", () => {
    if (token) showApp(); else showLogin();
    $("#loginForm").addEventListener("submit", login);
    $("#logout").addEventListener("click", logout);
    $("#refresh").addEventListener("click", () => loadPage(currentPage));
    $("#bookingSearch").addEventListener("input", () => { bookingsCurrentPage = 1; loadBookings(); });
    $("#statusFilter").addEventListener("change", () => { bookingsCurrentPage = 1; loadBookings(); });
    $("#addTech").addEventListener("click", () => techForm());
    $("#addService").addEventListener("click", () => serviceForm());
    $("#settingsForm").addEventListener("submit", saveSettings);
    $("#sideOpen").addEventListener("click", openSidebar);
    $("#sideClose").addEventListener("click", closeSidebar);
    $("#sidebarOverlay").addEventListener("click", closeSidebar);
    document.addEventListener("keydown", e => { if (e.key === "Escape") { closeSidebar(); closeDrawer(); } });
    document.body.addEventListener("click", e => {
      const go = e.target.closest("[data-page-go]");
      if (go) navigate(go.dataset.pageGo);
    });
    $$(".side-link[data-page]").forEach(b => b.addEventListener("click", () => navigate(b.dataset.page)));
    $("#bookingRows").addEventListener("change", handleBookingTableChange);
    $("#bookingRows").addEventListener("click", handleBookingTableClick);
    $("#recentBookings").addEventListener("click", handleBookingTableClick);
    $("#bookingsPage thead").addEventListener("click", handleTableSort);
  });

  async function login(e) {
    e.preventDefault();
    $("#loginError").textContent = "";
    try {
      const d = await api("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: $("#loginEmail").value, password: $("#loginPassword").value })
      });
      if (d.user.role !== "admin") throw new Error("Admin access required");
      token = d.token;
      localStorage.setItem("washgo:adminToken", token);
      showApp();
    } catch (err) {
      $("#loginError").textContent = err.message;
    }
  }

  function logout() {
    token = null;
    localStorage.removeItem("washgo:adminToken");
    closeSidebar();
    showLogin();
  }

  function showLogin() {
    $("#loginView").classList.remove("hidden");
    $("#appView").classList.add("hidden");
  }

  async function showApp() {
    try {
      const me = await api("/api/auth/me");
      if (me.role !== "admin") throw new Error("Admin access required");
      $("#mobileUser").textContent = me.name;
      $("#loginView").classList.add("hidden");
      $("#appView").classList.remove("hidden");
      loadPage("dashboard");
    } catch {
      logout();
    }
  }

  function openSidebar() {
    document.body.classList.add("sidebar-open");
    $("#sidebarOverlay").hidden = false;
    $("#sideOpen").setAttribute("aria-expanded", "true");
    $(".sidebar .side-link")?.focus();
  }

  function closeSidebar() {
    document.body.classList.remove("sidebar-open");
    $("#sidebarOverlay").hidden = true;
    $("#sideOpen").setAttribute("aria-expanded", "false");
  }

  async function navigate(page) {
    currentPage = page;
    closeSidebar();
    $$(".page").forEach(p => p.classList.add("hidden"));
    $(`#${page}Page`).classList.remove("hidden");
    $$(".side-link[data-page]").forEach(b => b.classList.toggle("active", b.dataset.page === page));
    const titles = {
      dashboard: ["Dashboard", "Overview of your business."],
      bookings: ["Bookings", "View, assign and update every booking."],
      technicians: ["Technicians", "Manage your service team."],
      services: ["Services", "Manage customer-facing service packages."],
      notifications: ["Notifications", "Booking and system activity."],
      settings: ["Settings", "Business configuration."]
    };
    $("#pageTitle").textContent = titles[page][0];
    $("#pageSub").textContent = titles[page][1];
    loadPage(page);
  }

  async function loadPage(page) {
    try {
      if (page === "dashboard") await loadDashboard();
      if (page === "bookings") await loadBookings();
      if (page === "technicians") await loadTechnicians();
      if (page === "services") await loadServices();
      if (page === "notifications") await loadNotifications();
      if (page === "settings") await loadSettings();
    } catch (e) {
      toast(e.message);
    }
  }

  function showDashboardLoading() {
    $("#stats").innerHTML = Array.from({ length: 5 }, () => `<div class="stat skeleton"><small>&nbsp;</small><b>&nbsp;</b></div>`).join("");
    $("#recentBookings").innerHTML = Array.from({ length: 4 }, () => `<div class="mini-book skeleton"><div><b>&nbsp;</b><small>&nbsp;</small></div></div>`).join("");
    $("#bookingsChart").innerHTML = `<div class="chart-title">New Bookings (Last 7 Days)</div><div class="chart-area">${Array.from({ length: 7 }, () => `<div class="chart-bar-group skeleton-bar"></div>`).join("")}</div>`;
  }

  async function loadDashboard() {
    showDashboardLoading();
    try {
      const d = await api("/api/admin/dashboard");
      const c = d.counts || {};
      $("#stats").innerHTML = [
        ["Total Bookings", c.total || 0],
        ["Today's Bookings", c.today || 0],
        ["Pending", c.pending || 0, "orange-stat"],
        ["In Progress", c.inProgress || 0],
        ["Completed Revenue", money(c.revenue), "orange-stat"]
      ].map(x => `<div class="stat ${x[2] || ""}"><small>${x[0]}</small><b>${x[1]}</b></div>`).join("");
      $("#pendingBadge").textContent = c.pending || 0;
      renderBookingsChart(d.chartData || []);
      $("#recentBookings").innerHTML = (d.recent || []).length ? d.recent.map(b => `
        <div class="mini-book">
          <div>
            <b>${esc(b.customerName || "Customer")}</b>
            <small>${esc(b.serviceName)} | ${esc(b.preferredDate)} ${esc(formatBookingTime(b.preferredTime))}</small>
            <small>${esc(b.id)} | Payment: ${esc(b.paymentStatus || "unpaid")}</small>
          </div>
          <div class="mini-book-actions">
            <span class="pill ${esc(b.status)}">${esc(String(b.status).replaceAll("_", " "))}</span>
            <button data-action="open" data-id="${esc(b.id)}" type="button">View</button>
          </div>
        </div>`).join("") : `
        <div class="empty-state">
          <h3>No bookings yet</h3>
          <p>New customer bookings will appear here with customer, service, schedule and payment details.</p>
          <div class="empty-actions">
            <a class="download" href="/" target="_blank" rel="noreferrer">Open Website</a>
            <a class="download" href="/#booking" target="_blank" rel="noreferrer">Create test booking</a>
          </div>
        </div>`;
    } catch (e) {
      $("#stats").innerHTML = "";
      $("#bookingsChart").innerHTML = "";
      $("#recentBookings").innerHTML = `<div class="empty-state error-state"><h3>Dashboard could not load</h3><p>${esc(e.message || "Please try again.")}</p><button id="retryDashboard" type="button">Retry</button></div>`;
      $("#retryDashboard")?.addEventListener("click", loadDashboard);
    }
  }

  function renderBookingsChart(data) {
    const chart = $("#bookingsChart");
    const maxCount = Math.max(1, ...data.map(d => d.count));
    chart.innerHTML = `<div class="chart-title">New Bookings (Last 7 Days)</div><div class="chart-area">${data.map(d => `
      <div class="chart-bar-group">
        <div class="chart-bar" style="height:${Math.max(8, d.count / maxCount * 100)}%" title="${d.count} bookings on ${d.date}">
          <span class="bar-label">${d.count}</span>
        </div>
        <span class="day-label">${esc(d.day)}</span>
      </div>`).join("")}</div>`;
  }

  async function loadBookings() {
    $("#bookingRows").innerHTML = `<tr><td colspan="8"><div class="table-state">Loading bookings...</div></td></tr>`;
    const url = `/api/admin/bookings?q=${encodeURIComponent($("#bookingSearch").value)}&status=${encodeURIComponent($("#statusFilter").value)}&sort=${sortColumn}&dir=${sortDirection}&page=${bookingsCurrentPage}&limit=${bookingsLimit}`;
    try {
      const [{ items, total }, techs] = await Promise.all([api(url), api("/api/admin/technicians")]);
      $("#bookingRows").innerHTML = items.length ? items.map(b => `<tr>
        <td data-label="Booking"><strong>${esc(b.id)}</strong><small>${new Date(b.createdAt).toLocaleString("en-IN")}</small></td>
        <td data-label="Customer"><strong>${esc(b.customerName)}</strong><small>${esc(b.phone)}${b.email ? " | " + esc(b.email) : ""}</small></td>
        <td data-label="Service">${esc(b.serviceName)}<small>${esc(b.vehicleType)} | ${money(b.price)}</small></td>
        <td data-label="Schedule">${esc(b.preferredDate)}<small>${esc(formatBookingTime(b.preferredTime))}</small></td>
        <td data-label="Technician"><select class="assign-tech" data-id="${esc(b.id)}"><option value="">Unassigned</option>${techs.filter(t => t.active).map(t => `<option value="${esc(t.id)}" ${b.technicianId === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select></td>
        <td data-label="Status"><select class="change-status" data-id="${esc(b.id)}">${["pending","assigned","confirmed","in_progress","completed","cancelled"].map(s => `<option ${b.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
        <td data-label="Payment"><select class="change-payment" data-id="${esc(b.id)}">${["unpaid","pending","paid","refunded"].map(s => `<option ${b.paymentStatus === s ? "selected" : ""}>${s}</option>`).join("")}</select></td>
        <td data-label="Actions"><div class="row-actions"><button class="orange-btn" data-action="open" data-id="${esc(b.id)}">View</button><button data-action="delete" data-id="${esc(b.id)}">Delete</button></div></td>
      </tr>`).join("") : `<tr><td colspan="8"><div class="empty-state small"><h3>No bookings found</h3><p>Try clearing search filters or open the website to create a booking.</p></div></td></tr>`;
      renderPagination(total);
    } catch (e) {
      $("#bookingRows").innerHTML = `<tr><td colspan="8"><div class="empty-state error-state"><h3>Bookings could not load</h3><p>${esc(e.message)}</p><button id="retryBookings" type="button">Retry</button></div></td></tr>`;
      $("#retryBookings")?.addEventListener("click", loadBookings);
    }
  }

  function renderPagination(total) {
    const totalPages = Math.max(1, Math.ceil(total / bookingsLimit));
    const el = $("#bookingsPagination");
    if (totalPages <= 1) { el.innerHTML = ""; return; }
    el.innerHTML = `<button id="prevPage" ${bookingsCurrentPage === 1 ? "disabled" : ""}>Previous</button><span>Page ${bookingsCurrentPage} of ${totalPages}</span><button id="nextPage" ${bookingsCurrentPage === totalPages ? "disabled" : ""}>Next</button>`;
    $("#prevPage").addEventListener("click", () => { bookingsCurrentPage--; loadBookings(); });
    $("#nextPage").addEventListener("click", () => { bookingsCurrentPage++; loadBookings(); });
  }

  function handleBookingTableChange(e) {
    const id = e.target.dataset.id;
    if (!id) return;
    if (e.target.matches(".assign-tech")) updateBooking(id, { technicianId: e.target.value });
    if (e.target.matches(".change-status")) updateBooking(id, { status: e.target.value });
    if (e.target.matches(".change-payment")) updateBooking(id, { paymentStatus: e.target.value });
  }

  function handleBookingTableClick(e) {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    if (btn.dataset.action === "open") openBooking(btn.dataset.id);
    if (btn.dataset.action === "delete") deleteBooking(btn.dataset.id);
  }

  function handleTableSort(e) {
    const th = e.target.closest("th[data-sort]");
    if (!th) return;
    sortDirection = sortColumn === th.dataset.sort && sortDirection === "desc" ? "asc" : "desc";
    sortColumn = th.dataset.sort;
    loadBookings();
  }

  async function updateBooking(id, patch) {
    try {
      await api("/api/admin/bookings/" + encodeURIComponent(id), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
      toast("Booking updated");
      if (currentPage === "dashboard") loadDashboard(); else loadBookings();
    } catch (e) {
      toast(e.message);
      loadPage(currentPage);
    }
  }

  async function openBooking(id) {
    try {
      const b = await api(`/api/admin/bookings/${encodeURIComponent(id)}`);
      openDrawer(`<button class="x" onclick="closeDrawer()" aria-label="Close">&times;</button><h2>Booking ${esc(b.id)}</h2><p><b>${esc(b.customerName)}</b> | ${esc(b.phone)}</p><p>${esc(b.location)}</p><p>${esc(b.serviceName)} | ${esc(b.vehicleType)} | <b>${money(b.price)}</b></p><p>${esc(b.preferredDate)} | ${esc(formatBookingTime(b.preferredTime))}</p><p>Status: <b>${esc(String(b.status).replaceAll("_"," "))}</b> | Payment: <b>${esc(b.paymentStatus)}</b></p><p>Technician: ${esc(b.technicianName || "Unassigned")}</p><p class="muted">Last updated: ${new Date(b.updatedAt).toLocaleString("en-IN")}</p><label for="drawerNotes">Admin notes</label><textarea id="drawerNotes" rows="4">${esc(b.notes || "")}</textarea><div class="drawer-actions"><button class="orange" onclick="saveBookingNotes('${esc(b.id)}')">Save notes</button><button onclick="closeDrawer()">Close</button></div>`);
    } catch (e) {
      toast(e.message);
    }
  }

  async function saveBookingNotes(id) { await updateBooking(id, { notes: $("#drawerNotes").value }); closeDrawer(); }
  function closeDrawer() { $("#drawer").classList.remove("open"); }
  function openDrawer(html) { $("#drawerContent").innerHTML = html; $("#drawer").classList.add("open"); $("#drawerContent").querySelector("button, input, textarea, select")?.focus(); }

  async function deleteBooking(id) {
    if (!confirm("Delete this booking permanently?")) return;
    try { await api("/api/admin/bookings/" + encodeURIComponent(id), { method: "DELETE" }); toast("Booking deleted"); loadBookings(); }
    catch (e) { toast(e.message); }
  }

  async function loadTechnicians() {
    const list = await api("/api/admin/technicians");
    $("#techList").innerHTML = list.length ? list.map(t => `<div class="item-card"><div class="grow"><b>${esc(t.name)}</b><small>${esc(t.phone)} | ${esc(t.skills || "")}</small></div><span class="pill ${t.active ? "completed" : "cancelled"}">${t.active ? "Active" : "Inactive"}</span><div class="item-actions"><button onclick='toggleTech("${esc(t.id)}",${!t.active})'>${t.active ? "Disable" : "Enable"}</button><button class="danger" onclick='deleteTech("${esc(t.id)}")'>Delete</button></div></div>`).join("") : `<div class="empty-state small"><h3>No technicians yet</h3><p>Add a technician to assign bookings.</p></div>`;
  }

  function techForm() { openDrawer(`<button class="x" onclick="closeDrawer()" aria-label="Close">&times;</button><h2>Add technician</h2><label>Name</label><input id="newTechName"><label>Phone</label><input id="newTechPhone"><label>Skills</label><input id="newTechSkills" placeholder="Car wash, detailing"><div class="drawer-actions"><button class="orange" onclick="createTech()">Create</button><button onclick="closeDrawer()">Cancel</button></div>`); }
  async function createTech() {
    const name = $("#newTechName").value.trim(), phone = $("#newTechPhone").value.trim(), skills = $("#newTechSkills").value.trim();
    if (name.length < 2 || !/^\+?[0-9\s-]{10,15}$/.test(phone)) return toast("Enter a valid name and phone.");
    await api("/api/admin/technicians", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, phone, skills }) });
    closeDrawer(); loadTechnicians(); toast("Technician created");
  }
  async function toggleTech(id, active) { await api("/api/admin/technicians/" + id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active }) }); loadTechnicians(); toast("Technician updated"); }
  async function deleteTech(id) { if (!confirm("Delete this technician?")) return; await api("/api/admin/technicians/" + id, { method: "DELETE" }); loadTechnicians(); toast("Technician deleted"); }

  async function loadServices() {
    servicesCache = await api("/api/admin/services");
    $("#serviceList").innerHTML = servicesCache.map(s => `<div class="item-card"><div class="grow"><b>${esc(s.name)}</b><small>${esc(s.category)} | ${money(s.price)} | ${s.duration} min</small></div><span class="pill ${s.active ? "completed" : "cancelled"}">${s.active ? "Active" : "Hidden"}</span><div class="item-actions"><button onclick='editServiceForm("${esc(s.id)}")'>Edit</button><button onclick='toggleService("${esc(s.id)}",${!s.active})'>${s.active ? "Hide" : "Show"}</button><button class="danger" onclick='deleteService("${esc(s.id)}")'>Delete</button></div></div>`).join("");
  }
  function serviceForm() { openDrawer(`<button class="x" onclick="closeDrawer()" aria-label="Close">&times;</button><h2>Add service</h2><label>Name</label><input id="newSvcName"><label>Category</label><select id="newSvcCat"><option>Car</option><option>Bike</option></select><label>Price</label><input id="newSvcPrice" type="number"><label>Duration (minutes)</label><input id="newSvcDuration" type="number" value="30"><label>Old price</label><input id="newSvcOld" type="number" value="0"><label>Image path</label><input id="newSvcImage" value="/assets/hero-car-care.jpg"><div class="drawer-actions"><button class="orange" onclick="createService()">Create</button><button onclick="closeDrawer()">Cancel</button></div>`); }
  function editServiceForm(id) {
    const s = servicesCache.find(x => x.id === id);
    if (!s) return toast("Service not found");
    openDrawer(`<button class="x" onclick="closeDrawer()" aria-label="Close">&times;</button><h2>Edit service</h2><label>Name</label><input id="editSvcName" value="${esc(s.name)}"><label>Category</label><select id="editSvcCat"><option ${s.category === "Car" ? "selected" : ""}>Car</option><option ${s.category === "Bike" ? "selected" : ""}>Bike</option></select><label>Price</label><input id="editSvcPrice" type="number" value="${s.price}"><label>Duration (minutes)</label><input id="editSvcDuration" type="number" value="${s.duration}"><label>Old price</label><input id="editSvcOld" type="number" value="${s.oldPrice || 0}"><label>Image path</label><input id="editSvcImage" value="${esc(s.image || "")}"><div class="drawer-actions"><button class="orange" onclick="updateService('${esc(id)}')">Save changes</button><button onclick="closeDrawer()">Cancel</button></div>`);
  }
  async function createService() {
    const payload = servicePayload("newSvc");
    if (!payload) return;
    await api("/api/admin/services", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    closeDrawer(); loadServices(); toast("Service created");
  }
  async function updateService(id) {
    const payload = servicePayload("editSvc");
    if (!payload) return;
    await api("/api/admin/services/" + id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    closeDrawer(); loadServices(); toast("Service updated");
  }
  function servicePayload(prefix) {
    const payload = { name: $(`#${prefix}Name`).value.trim(), category: $(`#${prefix}Cat`).value, price: Number($(`#${prefix}Price`).value), duration: Number($(`#${prefix}Duration`).value), oldPrice: Number($(`#${prefix}Old`).value || 0), image: $(`#${prefix}Image`).value.trim() };
    if (payload.name.length < 3 || payload.price <= 0 || payload.duration <= 0) { toast("Enter a valid service name, price and duration."); return null; }
    return payload;
  }
  async function toggleService(id, active) { await api("/api/admin/services/" + id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active }) }); loadServices(); toast("Service updated"); }
  async function deleteService(id) { if (!confirm("Delete this service?")) return; await api("/api/admin/services/" + id, { method: "DELETE" }); loadServices(); toast("Service deleted"); }

  async function loadNotifications() {
    const list = await api("/api/admin/notifications");
    $("#notificationList").innerHTML = list.length ? list.map(n => `<div class="item-card"><div class="grow"><b>${esc(n.title)}</b><small>${esc(n.message)} | ${new Date(n.createdAt).toLocaleString("en-IN")}</small></div>${n.read ? "" : `<button onclick='readNotification("${esc(n.id)}")'>Mark read</button>`}</div>`).join("") : `<div class="empty-state small"><h3>No notifications</h3><p>Booking activity will appear here.</p></div>`;
  }
  async function readNotification(id) { await api("/api/admin/notifications/" + id + "/read", { method: "PATCH" }); loadNotifications(); }
  async function loadSettings() { const s = await api("/api/settings"); $("#setName").value = s.businessName || ""; $("#setPhone").value = s.phone || ""; $("#setArea").value = s.serviceArea || ""; $("#setFee").value = s.pickupFee || 0; }
  async function saveSettings(e) { e.preventDefault(); await api("/api/admin/settings", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ businessName: $("#setName").value, phone: $("#setPhone").value, serviceArea: $("#setArea").value, pickupFee: $("#setFee").value }) }); toast("Settings saved"); }

  function formatBookingTime(value) { return String(value || "").includes(":") ? String(value) : ""; }
  function toast(t) { const x = $("#toast"); x.textContent = t; x.classList.add("show"); clearTimeout(window.tt); window.tt = setTimeout(() => x.classList.remove("show"), 2600); }
  function esc(v) { return String(v ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m])); }

  Object.assign(window, { closeDrawer, saveBookingNotes, toggleTech, deleteTech, createTech, editServiceForm, createService, updateService, toggleService, deleteService, readNotification });
})();
