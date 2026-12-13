const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
let services = [], vehicle = "Car";
let currentStep = 1;
const totalSteps = 3;
let isLocationServiceable = false; // Flag for service area check

document.addEventListener("DOMContentLoaded", async () => {
  setupCustomerAccount();
  const today = new Date();
  const iso = new Date(today.getTime() - today.getTimezoneOffset()*60000).toISOString().slice(0,10);
  $("#date").min = iso; $("#date").value = iso;

  // Setup Wizard
  setupWizard();

  $("#hamb")?.addEventListener("click", () => {
    const nav = $("#navLinks");
    const open = nav?.classList.toggle("open");
    $("#hamb")?.setAttribute("aria-expanded", String(Boolean(open)));
  });
  $$("#navLinks a").forEach(a => a.addEventListener("click", () => {
    $("#navLinks")?.classList.remove("open");
    $("#hamb")?.setAttribute("aria-expanded", "false");
  }));
  $$("[data-scroll]").forEach(b => b.addEventListener("click", () => document.querySelector(b.dataset.scroll)?.scrollIntoView({behavior:"smooth",block:"center"})));

  $$(".vehicle").forEach(b => b.addEventListener("click", () => {
    $$(".vehicle").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); 
    vehicle = b.dataset.v;
    renderServiceOptions();
  }));
  $("#addOnsContainer").addEventListener("change", updateTotal); // Listen for add-on changes

  try {
    services = await fetch("/api/services").then(r => r.json());
    renderServices(); renderServiceOptions(); updateTotal();
    await renderTimeSlots(); // Initial render for today's date
  } catch(e) { toast("Unable to load services"); }

  $("#service").addEventListener("change", updateTotal);
  $("#pickup").addEventListener("change", updateTotal);
  $("#date").addEventListener("change", renderTimeSlots);
  $("#location").addEventListener("input", updateLocationSummary);
  $("#location").addEventListener("blur", checkServiceability); // Service area check on blur
  $("#useCurrentLocation")?.addEventListener("click", fillCurrentLocation);
  $("#bookLastBookingBtn").addEventListener("click", bookLastBooking);
  $("#bookingForm").addEventListener("submit", createBooking);
  $$("#bookingForm input[required]").forEach(i => i.addEventListener("input", () => validateField(i)));
  $("#closeSuccess").addEventListener("click", closeModal);
  $("#newBooking").addEventListener("click", () => { 
    closeModal(); 
    $("#bookingForm").reset(); 
    $("#date").value=iso; 
    renderServiceOptions(); 
    updateTotal();
    goToStep(1);
  });

  // Check for last booking and show button if available
  if (localStorage.getItem("washgo:lastBooking")) {
    $("#bookLastBookingBtn").style.display = "inline-block";
  }
  updateLocationSummary();
});

function setupWizard() {
  const form = $("#bookingForm");
  form.classList.add('wizard-form');

  // Create wizard structure
  const wizardContainer = document.createElement('div');
  wizardContainer.innerHTML = `
    <div class="wizard-progress">
      <div class="wizard-progress-bar"></div>
    </div>
    <div id="wizardStepsContainer">
      <div id="step1" class="wizard-step active"></div>
      <div id="step2" class="wizard-step"></div>
      <div id="step3" class="wizard-step"></div>
    </div>
    <div class="wizard-nav">
      <button type="button" class="btn white" id="prevBtn">Back</button>
      <button type="button" class="btn orange" id="nextBtn">Next</button>
      <button type="submit" class="btn orange book-btn" style="display:none;">Book Now →</button>
    </div>
  `;

  // Insert wizard structure into the form, replacing the original content
  form.prepend(wizardContainer);
  const step1 = form.querySelector("#step1");
  const step2 = form.querySelector("#step2");
  const step3 = form.querySelector("#step3");
  // Move existing form content into wizard steps after the wrapper exists in DOM
  step1?.append($("#step1-content"));
  step2?.append($("#step2-content"));
  step3?.append($("#step3-content"));
  form.append($(".secure")); // Keep secure text at the bottom of the form

  // Move the original submit button into the wizard-nav
  const originalSubmitBtn = form.querySelector('button[type="submit"]');
  if (originalSubmitBtn) {
    $('.wizard-nav').append(originalSubmitBtn);
  }

  $("#nextBtn").addEventListener("click", () => {
    if (currentStep === 2 && !$("#time").value) {
      toast("Please choose a time slot first.");
      $("#timeSlots")?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    goToStep(currentStep + 1);
  });
  $("#prevBtn").addEventListener("click", () => goToStep(currentStep - 1));

  updateWizardControls();
}

function goToStep(step) {
  if (step > currentStep) { // Moving forward
    if (!validateStep(currentStep)) {
      toast("Please fill all required fields correctly.");
      return;
    }
  }

  currentStep = Math.max(1, Math.min(step, totalSteps));

  $$(".wizard-step").forEach(s => s.classList.remove("active"));
  $(`#step${currentStep}`).classList.add("active");

  updateWizardControls();
}

function updateWizardControls() {
  $("#prevBtn").style.display = (currentStep === 1) ? "none" : "inline-block";
  $("#nextBtn").style.display = (currentStep === totalSteps) ? "none" : "inline-block";
  $('#bookingForm button[type="submit"]').style.display = (currentStep === totalSteps) ? "inline-block" : "none";
  const nextBtn = $("#nextBtn");
  if (nextBtn) {
    nextBtn.textContent = currentStep === 2 && !$("#time").value ? "Select a time" : "Next";
  }

  const progress = (currentStep - 1) / (totalSteps - 1) * 100;
  $(".wizard-progress-bar").style.width = `${progress}%`;
}

function renderServiceOptions(){
  const select=$("#service"), current=select.value;
  let list = services;
  if (vehicle === "Car" || vehicle === "Bike") {
    list = services.filter(s => s.category === vehicle);
  } else {
    // Default to 'Car' services for other vehicle types, or handle as needed
    list = services.filter(s => s.category === "Car");
  }
  // If filtering results in an empty list for some reason, fall back to all services
  if (list.length === 0) list = services;
  select.innerHTML=list.map(s=>`<option value="${s.id}">${esc(s.name)} — ₹${s.price}</option>`).join("");
  if(current && list.some(s=>s.id===current)) {
    select.value=current;
  } else if (list.length > 0) {
    select.value = list[0].id; // Select the first service if current is not found
  }

  // Render add-ons for the newly selected service
  const selectedService = services.find(s => s.id === select.value);
  const addOnsContainer = $("#addOnsContainer");
  if (selectedService && selectedService.addOns && selectedService.addOns.length > 0) {
    addOnsContainer.innerHTML = `<p class="add-ons-title">Optional Add-ons:</p>` + selectedService.addOns.map(addon => `
      <label class="addon-checkbox-label"><input type="checkbox" class="addon-checkbox" data-id="${addon.id}" data-price="${addon.price}"> ${esc(addon.name)} (+₹${addon.price})</label>
    `).join("");
    addOnsContainer.style.display = 'block';
  } else {
    addOnsContainer.innerHTML = '';
    addOnsContainer.style.display = 'none';
  }
  updateTotal();
}
function renderServices(){
  $("#serviceCards").innerHTML=services.map((s,i)=>`<article class="service-card"><div class="service-photo"><img src="${s.image||"/assets/hero-car-care.jpg"}" alt="${esc(s.name)}"><span class="badge">${i===1?"Bestseller":"Popular"}</span></div><div class="service-info"><h3>${esc(s.name)}</h3><p class="service-desc">${esc((s.description||s.category+" service").slice(0,120))}${(s.description&&s.description.length>120)?"...":""}</p><div class="price-line"><strong>₹${s.price}</strong>${s.oldPrice?`<del>₹${s.oldPrice}</del>`:""}<span>◷ ${s.duration} min</span></div><div class="service-actions"><button class="btn white small service-details" data-id="${s.id}">Details</button><button class="btn orange small" data-id="${s.id}" onclick="selectServiceAndScroll('${s.id}')">Select Service</button></div></div></article>`).join("");
}

// Open details modal for a service
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.service-details');
  if (!btn) return;
  const id = btn.dataset.id;
  openServiceModal(id);
});

function openServiceModal(id){
  const s = services.find(x=>x.id===id); if(!s) return;
  const modal = document.getElementById('serviceModal');
  modal.querySelector('.modal').innerHTML = `
    <button class="x" id="closeService">×</button>
    <div style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap">
      <img src="${s.image||'/assets/hero-car-care.jpg'}" alt="${esc(s.name)}" style="width:160px;height:auto;border-radius:10px;object-fit:cover">
      <div style="flex:1;text-align:left">
        <h2>${esc(s.name)}</h2>
        <p style="color:#555">${esc(s.description||'—')}</p>
        <ul style="padding-left:18px;color:#444;margin:8px 0"><li>Category: ${esc(s.category)}</li><li>Duration: ${s.duration} min</li><li>Price: ₹${s.price}${s.oldPrice?` (Was ₹${s.oldPrice})`:''}</li></ul>
        <div style="display:flex;gap:8px;margin-top:12px"><button class="btn orange" onclick="selectServiceAndScroll('${s.id}')">Select Service</button><button class="btn white" id="closeService2">Close</button></div>
      </div>
    </div>
  `;
  modal.classList.add('open');
  // attach close handlers
  modal.querySelectorAll('#closeService, #closeService2').forEach(b=>b.addEventListener('click', ()=>modal.classList.remove('open')));
}

function selectServiceAndScroll(id, preselectedAddOns = []) {
  const sel = document.getElementById('service');
  if(sel){
    sel.value = id;
    renderServiceOptions(); // Re-render to show correct add-ons
    // Pre-select add-ons if provided
    preselectedAddOns.forEach(addonId => {
      const checkbox = $(`input.addon-checkbox[data-id="${addonId}"]`);
      if (checkbox) checkbox.checked = true;
    });
    updateTotal();
    document.getElementById('booking').scrollIntoView({behavior:'smooth',block:'center'});
    sel.focus({preventScroll:true});
  }
  document.getElementById('serviceModal').classList.remove('open');
}
function updateTotal(){
  const service = services.find(x => x.id === $("#service").value);
    if (!service) {
      $("#total").textContent = "₹0";
      $("#totalDuration").textContent = "";
      return;
    }
    const pickupFee = $("#pickup").checked ? 99 : 0; // Use a configurable value in a real app
    const checkedAddOns = Array.from($$(".addon-checkbox:checked"))
      .map(cb => (service.addOns || []).find(a => a.id === cb.dataset.id))
      .filter(Boolean);
    const addOnsTotal = checkedAddOns.reduce((s,a)=>s+(Number(a.price)||0),0);
    const addOnsDuration = checkedAddOns.reduce((s,a)=>s+(Number(a.duration)||0),0);
    const total = Number(service.price) + pickupFee + addOnsTotal;
    $("#total").textContent = "₹" + total;
    $("#totalDuration").textContent = ` · approx ${Number(service.duration) + addOnsDuration} min`;
}

// Function to update total based on selected add-ons
$$("#addOnsContainer").forEach(container => container.addEventListener("change", updateTotal));
$("#pickup").addEventListener("change", updateTotal);
$("#service").addEventListener("change", renderServiceOptions); // Re-render add-ons when service changes

async function renderTimeSlots() {
  const date = $("#date").value;
  const timeSlotContainer = $("#timeSlots");
  timeSlotContainer.innerHTML = '<span class="spinner-small"></span> Loading slots...';

  try {
    const slots = await fetch(`/api/availability?date=${date}`).then(r => r.json());
    if (!slots || slots.error) throw new Error(slots.error || 'Failed to load');

    if (slots.every(s => !s.available)) {
      timeSlotContainer.innerHTML = '<p class="muted">No slots available for this date.</p>';
      return;
    }

    timeSlotContainer.innerHTML = slots.map(slot =>
      `<button type="button" class="time-slot ${slot.available ? '' : 'disabled'}" data-time="${slot.time}" ${!slot.available ? 'disabled' : ''}>
         ${formatTime(slot.time)}
       </button>`
    ).join("");

    timeSlotContainer.querySelectorAll('.time-slot').forEach(btn => {
      btn.addEventListener('click', () => {
        timeSlotContainer.querySelectorAll('.time-slot').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        $("#time").value = btn.dataset.time; // Store 24h format in hidden input for submission
        updateWizardControls();
      });
    });

  } catch (e) {
    timeSlotContainer.innerHTML = `<p class="error">Could not load slots. ${e.message}</p>`;
  }
}

async function checkServiceability() {
  const locationInput = $("#location");
  const feedbackEl = $("#locationFeedback");
  const location = locationInput.value.trim();

  if (location.length < 3) {
    feedbackEl.innerHTML = '';
    isLocationServiceable = false;
    updateLocationSummary();
    return;
  }

  feedbackEl.innerHTML = '<span class="spinner-small"></span> Checking service area...';
  feedbackEl.className = 'feedback-message';

  try {
    const res = await fetch(`/api/service-area-check?location=${encodeURIComponent(location)}`);
    const { isServiceable } = await res.json();
    isLocationServiceable = isServiceable;
    feedbackEl.innerHTML = isServiceable ? 'Service available here.' : 'Sorry, we do not serve this area yet.';
    feedbackEl.className = isServiceable ? 'feedback-message success' : 'feedback-message error';
  } catch (e) {
    feedbackEl.innerHTML = 'Could not check service area.';
    feedbackEl.className = 'feedback-message warning';
  }
  updateLocationSummary();
}

function updateLocationSummary() {
  const input = $("#location");
  const summary = $("#locationSummary");
  if (!input || !summary) return;
  const value = input.value.trim();
  summary.textContent = value ? `Captured address: ${value}` : "Add your service address to continue.";
}

function fillCurrentLocation() {
  if (!navigator.geolocation) {
    toast("Location access is not available in this browser.");
    return;
  }
  toast("Getting your current location...");
  navigator.geolocation.getCurrentPosition(
    pos => {
      $("#location").value = `Current location (${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)})`;
      updateLocationSummary();
      checkServiceability();
    },
    () => toast("Could not access your current location.")
  );
}
function validateField(input) {
  let valid = true;
  let message = "";
  input.classList.remove("is-invalid");
  $(`#${input.id}Error`).textContent = "";

  if (input.required && !input.value.trim()) {
    valid = false;
    message = "This field is required.";
  } else if (input.id === 'phone' && !/^\+?[0-9\s-]{10,15}$/.test(input.value)) {
    valid = false;
    message = "Please enter a valid phone number.";
  }

  if (!valid) {
    input.classList.add("is-invalid");
    $(`#${input.id}Error`).textContent = message;
  }
  return valid;
}

function validateStep(step) {
  let isValid = true;
  $$(`#step${step} input[required]`).forEach(input => {
    if (!validateField(input)) isValid = false;
  });
  if (step === 2 && !$("#time").value) {
    toast("Please select a time slot.");
    isValid = false;
  }
  if (step === 3 && !isLocationServiceable) {
    toast("Please enter a serviceable location.");
    isValid = false;
  }
  return isValid;
}

function prefillBookingForm(bookingData) {
  if (!bookingData) return;

  // Reset form and go to step 1
  $("#bookingForm").reset();
  goToStep(1);

  // Vehicle Type
  $$(".vehicle").forEach(btn => {
    btn.classList.remove("active");
    if (btn.dataset.v === bookingData.vehicleType) {
      btn.classList.add("active");
      vehicle = bookingData.vehicleType;
    }
  });

  // Service and Add-ons
  selectServiceAndScroll(bookingData.serviceId, bookingData.addOns?.map(a => a.id) || []);

  // Pickup/Drop
  $("#pickup").checked = bookingData.pickupDrop;

  // Date and Time
  $("#date").value = bookingData.preferredDate;
  renderTimeSlots().then(() => {
    const selectedTimeBtn = $(`button.time-slot[data-time="${bookingData.preferredTime}"]`);
    if (selectedTimeBtn) {
      selectedTimeBtn.click(); // Simulate click to select and set #time.value
    }
  });

  // Customer Details
  $("#customerName").value = bookingData.customerName;
  $("#phone").value = bookingData.phone;
  $("#email").value = bookingData.email;
  $("#location").value = bookingData.location;
  $("#notes").value = bookingData.notes;
  $("#payment").value = bookingData.paymentMethod;
  updateTotal();
}

async function createBooking(e){
  e.preventDefault();
  let isFormValid = true;
  for (let i = 1; i <= totalSteps; i++) {
    if (!validateStep(i)) {
      isFormValid = false;
      goToStep(i); // Go to the first invalid step
      break;
    }
  }

  if (!isFormValid) return toast("Please fix the errors in the form.");

  const serviceId = $("#service").value;
  const selectedAddOns = Array.from($$(".addon-checkbox:checked")).map(cb => {
    const addonService = services.find(s => s.id === serviceId);
    const addon = addonService?.addOns?.find(a => a.id === cb.dataset.id);
    return addon ? { id: addon.id, name: addon.name, price: addon.price, duration: addon.duration } : null;
  }).filter(Boolean);

  const payload={customerName:$("#customerName").value,phone:$("#phone").value,email:$("#email").value,vehicleType:vehicle,serviceId:serviceId,location:$("#location").value,pickupDrop:$("#pickup").checked,preferredDate:$("#date").value,preferredTime:$("#time").value,notes:$("#notes").value,paymentMethod:$("#payment")?.value || 'Cash on Service', addOns: selectedAddOns};
  const button=e.submitter || $('#bookingForm button[type="submit"]');
  if (button.dataset.loading === "true") return;
  button.dataset.loading = "true";
  button.disabled=true;
  button.innerHTML='<span class="spinner"></span> Creating booking…';
  try{
    const customerToken = localStorage.getItem("washgo:customerToken");
    const endpoint = payload.paymentMethod === "Online" ? "/api/payments/create-checkout" : "/api/bookings";
    const r=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json",...(customerToken?{Authorization:`Bearer ${customerToken}`}:{})},body:JSON.stringify(payload)});
    const d=await r.json(); if(!r.ok)throw new Error(d.error);
    if (d.url) { window.location.assign(d.url); return; }
    $("#successText").innerHTML=`Your booking <b>${d.booking.id}</b> is confirmed for ${esc(d.booking.preferredDate)} at ${esc(formatTime(d.booking.preferredTime))}.<br>Total: <b>₹${d.booking.price}</b>`;
    $("#trackLink").href=d.booking.trackingUrl;
    $("#successModal").classList.add("open");
    localStorage.setItem("washgo:lastBooking",JSON.stringify(d.booking));
    if("Notification" in window && Notification.permission==="default") Notification.requestPermission();
  }catch(err){toast(err.message||"Booking failed");}
  finally{button.dataset.loading="false";button.disabled=false;button.textContent="Book Now →";}
}
function closeModal(){$("#successModal").classList.remove("open")}

function bookLastBooking() {
  const lastBooking = localStorage.getItem("washgo:lastBooking");
  if (lastBooking) {
    prefillBookingForm(JSON.parse(lastBooking));
    toast("Booking form pre-filled with your last booking!");
  } else {
    toast("No last booking found.");
  }
}
function toast(t){const x=$("#toast");x.textContent=t;x.classList.add("show");clearTimeout(window._toast);window._toast=setTimeout(()=>x.classList.remove("show"),2600)}
function formatTime(time24) {
  if (!time24) return '';
  const [hour, minute] = time24.split(':');
  const h = parseInt(hour, 10);
  return `${h % 12 === 0 ? 12 : h % 12}:${minute} ${h >= 12 ? 'PM' : 'AM'}`;
}
function esc(v){return String(v??"").replace(/[&<>"']/g,m=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[m]))}

function customerHeaders(){const token=localStorage.getItem("washgo:customerToken");return token?{Authorization:`Bearer ${token}`}:{}}
async function customerApi(url, options={}){const r=await fetch(url,{...options,headers:{...customerHeaders(),...(options.headers||{})}});const d=await r.json();if(!r.ok)throw new Error(d.error||"Something went wrong");return d}
function setAuthError(message=""){const el=$("#authError");if(el)el.textContent=message}
function showAuthForm(name){["loginFormSimple","registerForm","forgotForm","resetForm"].forEach(id=>{const form=$("#"+id);if(form)form.style.display=id===name?"block":"none"});setAuthError()}
async function setupCustomerAccount(){
  const authModal=$("#authModal"), signIn=$("#signinBtn"), account=$("#accountMenu");
  signIn?.addEventListener("click",()=>{showAuthForm("loginFormSimple");authModal.classList.add("open");$("#loginEmailSimple").focus()});
  $("#closeAuth")?.addEventListener("click",()=>authModal.classList.remove("open"));
  $("#showRegister")?.addEventListener("click",()=>showAuthForm("registerForm")); $("#showLogin")?.addEventListener("click",()=>showAuthForm("loginFormSimple"));
  $("#showForgot")?.addEventListener("click",()=>showAuthForm("forgotForm")); $("#backToLogin")?.addEventListener("click",()=>showAuthForm("loginFormSimple"));
  $("#loginFormSimple")?.addEventListener("submit",async e=>{e.preventDefault();try{const d=await customerApi("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("#loginEmailSimple").value,password:$("#loginPasswordSimple").value})});if(d.user.role!=="customer")throw new Error("Use the admin console for this account.");localStorage.setItem("washgo:customerToken",d.token);authModal.classList.remove("open");await refreshCustomer();toast("Signed in successfully")}catch(err){setAuthError(err.message)}});
  $("#registerForm")?.addEventListener("submit",async e=>{e.preventDefault();try{const password=$("#regPassword").value;if(!/(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}/.test(password))throw new Error("Use 8+ characters with upper-case, lower-case and a number.");const d=await customerApi("/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:$("#regName").value,email:$("#regEmail").value,phone:$("#regPhone").value,password})});localStorage.setItem("washgo:customerToken",d.token);authModal.classList.remove("open");await refreshCustomer();toast("Account created") }catch(err){setAuthError(err.message)}});
  $("#forgotForm")?.addEventListener("submit",async e=>{e.preventDefault();try{const d=await customerApi("/api/auth/forgot-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:$("#forgotEmail").value})});setAuthError(d.message)}catch(err){setAuthError(err.message)}});
  const resetToken=new URLSearchParams(location.search).get("reset");if(resetToken){authModal.classList.add("open");showAuthForm("resetForm")}
  $("#resetForm")?.addEventListener("submit",async e=>{e.preventDefault();try{const d=await customerApi("/api/auth/reset-password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({token:resetToken,password:$("#resetPassword").value})});history.replaceState({},"",location.pathname);showAuthForm("loginFormSimple");setAuthError(d.message)}catch(err){setAuthError(err.message)}});
  $("#accountToggle")?.addEventListener("click",()=>{const panel=$("#accountPanel"),open=panel.hidden;panel.hidden=!open;$("#accountToggle").setAttribute("aria-expanded",String(open))});
  account?.addEventListener("click",e=>{const action=e.target.dataset.accountAction;if(action==="logout"){localStorage.removeItem("washgo:customerToken");refreshCustomer();toast("Signed out")}if(action==="bookings")loadMyBookings();if(action==="profile")openProfile()});
  $("#closeMyBookings")?.addEventListener("click",()=>$("#myBookingsModal").classList.remove("open"));$("#closeProfile")?.addEventListener("click",()=>$("#profileModal").classList.remove("open"));
  $("#profileForm")?.addEventListener("submit",saveProfile); await refreshCustomer();
}
async function refreshCustomer(){const token=localStorage.getItem("washgo:customerToken"), signIn=$("#signinBtn"), account=$("#accountMenu");if(!token){signIn.hidden=false;account.hidden=true;return}try{const user=await customerApi("/api/auth/me");signIn.hidden=true;account.hidden=false;$("#accountName").textContent=user.name;$("#accountToggle").textContent=user.name.split(" ")[0]}catch{localStorage.removeItem("washgo:customerToken");signIn.hidden=false;account.hidden=true}}
async function loadMyBookings(){try{const list=$("#myBookingsList");list.innerHTML="<p class='muted'>Loading bookings...</p>";$("#myBookingsModal").classList.add("open");const items=await customerApi("/api/me/bookings");list.innerHTML=items.length?items.map(b=>`<article class="booking-card"><h3>${esc(b.serviceName)} <small>${esc(b.status.replaceAll("_"," "))}</small></h3><p>${esc(b.preferredDate)} at ${esc(formatTime(b.preferredTime))} · ₹${esc(b.price)}</p><p>${esc(b.location)}</p><p>Technician: ${esc(b.technicianName||"Being assigned")} · Payment: ${esc(b.paymentStatus)}</p><div class="booking-card-actions"><a href="${b.trackingUrl}">Track</a><button data-rebook='${encodeURIComponent(JSON.stringify(b))}'>Book again</button>${!["completed","cancelled"].includes(b.status)?`<button data-reschedule="${b.id}">Reschedule</button><button data-cancel="${b.id}">Cancel</button>`:""}</div><small class="muted">Cancel/reschedule may be blocked near the service time.</small></article>`).join(""):"<div class='booking-card empty-state'><h3>No bookings yet</h3><p>Your bookings will appear here after you reserve a service.</p><button class='btn orange' type='button' data-scroll-booking>Book a service</button></div>";list.querySelector("[data-scroll-booking]")?.addEventListener("click",()=>{$("#myBookingsModal").classList.remove("open");document.querySelector("#booking").scrollIntoView({behavior:"smooth"})});list.querySelectorAll("[data-cancel]").forEach(btn=>btn.onclick=async()=>{if(confirm("Cancel this booking? Cancellations may be blocked close to the service time.")){try{btn.disabled=true;await customerApi(`/api/bookings/${btn.dataset.cancel}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"cancel"})});loadMyBookings();toast("Booking cancelled")}catch(e){toast(e.message);btn.disabled=false}}});list.querySelectorAll("[data-reschedule]").forEach(btn=>btn.onclick=async()=>{const date=prompt("New service date (YYYY-MM-DD):");const time=prompt("New time (HH:MM, for example 10:00):");if(!date||!time)return;try{btn.disabled=true;await customerApi(`/api/bookings/${btn.dataset.reschedule}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({preferredDate:date,preferredTime:time})});loadMyBookings();toast("Booking rescheduled")}catch(e){toast(e.message);btn.disabled=false}});list.querySelectorAll("[data-rebook]").forEach(btn=>btn.onclick=()=>{prefillBookingForm(JSON.parse(decodeURIComponent(btn.dataset.rebook)));$("#myBookingsModal").classList.remove("open");document.querySelector("#booking").scrollIntoView({behavior:"smooth"})})}catch(e){$("#myBookingsList").innerHTML=`<div class='booking-card empty-state'><h3>Could not load bookings</h3><p>${esc(e.message)}</p><button class='btn orange' type='button' onclick='loadMyBookings()'>Retry</button></div>`;$("#myBookingsModal").classList.add("open");toast(e.message)}}
async function openProfile(){try{const [user,prefs]=await Promise.all([customerApi("/api/auth/me"),customerApi("/api/me/preferences")]);$("#profileName").value=user.name;$("#profilePhone").value=user.phone;$("#profileAddresses").value=prefs.addresses.join("\n");$("#profileVehicles").value=prefs.vehicles.join("\n");$("#profileModal").classList.add("open")}catch(e){toast(e.message)}}
async function saveProfile(e){e.preventDefault();try{await customerApi("/api/me/profile",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:$("#profileName").value,phone:$("#profilePhone").value})});await customerApi("/api/me/preferences",{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({addresses:$("#profileAddresses").value.split("\n"),vehicles:$("#profileVehicles").value.split("\n")})});$("#profileModal").classList.remove("open");refreshCustomer();toast("Profile saved")}catch(err){toast(err.message)}}
