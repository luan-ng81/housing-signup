// ── State ────────────────────────────────────────────────────
let selectedSize = null;
let selectedAge  = null;

// ── On load: check if we're on the right page ────────────────
document.addEventListener('DOMContentLoaded', async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const onScchaPage = tab.url && tab.url.includes('portal-scchousingauthority.securecafe.com');

  if (onScchaPage) {
    document.getElementById('main-ui').style.display = 'block';
  } else {
    document.getElementById('wrong-page').style.display = 'block';
  }
});

// ── Category button clicks ────────────────────────────────────
document.querySelectorAll('.cat-btn').forEach(btn => {
  btn.addEventListener('click', function () {
    const group = this.dataset.group;

    // Deselect others in the same group
    document.querySelectorAll(`.cat-btn[data-group="${group}"]`).forEach(b => {
      b.classList.remove('selected');
    });
    this.classList.add('selected');

    if (group === 'sz')  selectedSize = parseInt(this.dataset.value);
    if (group === 'age') selectedAge  = parseInt(this.dataset.value);

    // Enable apply button once both categories are chosen
    if (selectedSize !== null && selectedAge !== null) {
      document.getElementById('apply-btn').disabled = false;
      document.getElementById('apply-btn').textContent = 'Check Eligible Boxes';
    }

    // Clear any previous result when selection changes
    document.getElementById('result').style.display = 'none';
  });
});

// ── Shared runner ─────────────────────────────────────────────
async function runAction(action) {
  if (action === 'check' && (selectedSize === null || selectedAge === null)) return;

  const applyBtn  = document.getElementById('apply-btn');
  const removeBtn = document.getElementById('remove-btn');
  applyBtn.disabled = true;
  removeBtn.disabled = true;
  applyBtn.textContent  = action === 'check' ? 'Checking…' : 'Check Eligible Boxes';
  removeBtn.textContent = action === 'remove' ? 'Removing…' : 'Remove Checks';

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: runCheckboxLogic,
      args: [selectedSize, selectedAge, action]
    });

    if (results && results[0] && results[0].result) {
      showResult(results[0].result, action);
    } else {
      showError('Could not read the page. Make sure you are on the SCCHA waitlist form.');
    }
  } catch (err) {
    showError('Error: ' + err.message);
  }

  applyBtn.disabled  = false;
  removeBtn.disabled = false;
  applyBtn.textContent  = 'Check Eligible Boxes';
  removeBtn.textContent = 'Remove Checks';
}

document.getElementById('apply-btn').addEventListener('click', () => runAction('check'));
document.getElementById('remove-btn').addEventListener('click', () => runAction('remove'));

// Remove button is always enabled — no profile needed to clear checkboxes
document.getElementById('remove-btn').disabled = false;

// ── Show result ───────────────────────────────────────────────
function showResult({ affected, skipped, ineligible, affectedNames }, action) {
  const box     = document.getElementById('result');
  const text    = document.getElementById('result-text');
  const details = document.getElementById('checked-details');
  const list    = document.getElementById('checked-list');

  box.style.display = 'block';

  if (affected === 0 && skipped === 0) {
    box.className = 'warning';
    text.innerHTML = '<strong>No checkboxes found.</strong><br>The waitlist table was not detected on this page.';
    details.style.display = 'none';
    return;
  }

  const isCheck = action === 'check';
  box.className = affected > 0 ? 'success' : 'warning';
  text.innerHTML =
    `<strong>Done!</strong><br>` +
    (isCheck
      ? `&#9989; Checked: <strong>${affected}</strong> waitlists<br>`
      : `&#10134; Unchecked: <strong>${affected}</strong> waitlists<br>`) +
    `&#9197; Already enrolled (skipped): <strong>${skipped}</strong><br>` +
    `&#10060; Not eligible: <strong>${ineligible}</strong>`;

  if (affectedNames && affectedNames.length > 0) {
    details.style.display = 'block';
    list.innerHTML = affectedNames.map(n => `&bull; ${n}`).join('<br>');
  } else {
    details.style.display = 'none';
  }
}

function showError(msg) {
  const box  = document.getElementById('result');
  const text = document.getElementById('result-text');
  box.style.display = 'block';
  box.className = 'error';
  text.innerHTML = msg;
  document.getElementById('checked-details').style.display = 'none';
}

// ── Injected into the page ────────────────────────────────────
// NOTE: This function runs in the context of the housing page,
// not the extension. It cannot reference anything outside itself.
function runCheckboxLogic(sz, maxAge, action) {

  // Eligible bedroom type per household size.
  // Rule: 1–2 people → 1BR max.  3–4 → 2BR.  5–6 → 3BR.  7+ → 4BR.
  // 1 person also qualifies for Studio and SRO.
  const eligibleBeds =
    sz === 1 ? ['studio', 'sro', '1br'] :
    sz === 2 ? ['1br'] :
    sz === 3 ? ['2br'] :
    sz === 5 ? ['3br'] :
               ['4br'];            // sz === 7 (7+ people)

  // Cumulative age eligibility:
  //   Under 55  → only unrestricted properties (no age requirement)
  //   55–59     → unrestricted + 55+ properties
  //   60–61     → unrestricted + 55+ + 60+ properties
  //   62+       → unrestricted + 55+ + 60+ + 62+ (everything)
  const allowedAgeRestrictions =
    maxAge === 0  ? [0] :
    maxAge === 55 ? [0, 55] :
    maxAge === 60 ? [0, 55, 60] :
                    [0, 55, 60, 62];  // 62+ qualifies for all

  function getMinAge(text) {
    const m = text.match(/(\d{2})\+/);
    return m ? parseInt(m[1]) : 0;
  }

  // Parse bedroom count from description text.
  // Handles: 1BR / 2BR / 1PN / 2PN / "1 phòng ngủ" / ranges like "1-3BR"
  function getBedrooms(text) {
    const beds = [];

    if (/studio/i.test(text))  beds.push('studio');
    if (/\bsro\b/i.test(text)) beds.push('sro');

    // Range like "1-3BR", "1-3PN", "1-3 phòng"
    const range = text.match(/([1-4])\s*[-–]\s*([1-4])\s*(br|pn|ph)/i);
    if (range) {
      for (let i = parseInt(range[1]); i <= parseInt(range[2]); i++) {
        if (!beds.includes(i + 'br')) beds.push(i + 'br');
      }
    }

    // Individual counts: "2BR", "2PN", "2 phòng", "2 Phòng Ngủ"
    // \b ensures we don't match digits inside longer numbers (e.g. 365)
    const individual = text.match(/\b([1-4])\s*(br|pn|ph)/gi);
    if (individual) {
      individual.forEach(match => {
        const n = parseInt(match); // parseInt stops at first non-digit
        if (n >= 1 && n <= 4 && !beds.includes(n + 'br')) beds.push(n + 'br');
      });
    }

    return beds;
  }

  // ── Find all checkboxes on the page (multiple strategies) ──
  // Strategy 1: checkboxes named chk_WL_* or chk_ExistingWL_*
  let checkboxes = Array.from(
    document.querySelectorAll('input[type="checkbox"][name^="chk_"]')
  );

  // Strategy 2: any checkbox inside a table row (fallback)
  if (checkboxes.length === 0) {
    checkboxes = Array.from(
      document.querySelectorAll('table tr input[type="checkbox"]')
    );
  }

  if (checkboxes.length === 0) return null;

  let affected = 0, skipped = 0, ineligible = 0;
  const affectedNames = [];

  // ── Remove All: uncheck every non-disabled checkbox and return ──
  if (action === 'remove') {
    checkboxes.forEach(cb => {
      if (cb.disabled) { skipped++; return; }
      const row      = cb.closest('tr');
      const nameCell = row && (row.querySelector('td[data-label="Danh sách chờ"]') || row.querySelectorAll('td')[cb.closest('td') ? Array.from(row.querySelectorAll('td')).indexOf(cb.closest('td')) + 1 : 1]);
      if (cb.checked) { cb.click(); affected++; affectedNames.push(nameCell ? nameCell.textContent.trim() : ''); }
    });
    return { affected, skipped, ineligible, affectedNames };
  }

  // ── Check: first clear everything, then check eligible boxes ──
  checkboxes.forEach(cb => { if (!cb.disabled && cb.checked) cb.click(); });

  checkboxes.forEach(checkbox => {
    if (checkbox.disabled) { skipped++; return; }

    const row = checkbox.closest('tr');
    if (!row) return;

    let nameCell = row.querySelector('td[data-label="Danh sách chờ"]');
    let descCell = row.querySelector('td[data-label="Sự miêu tả"]');

    if (!nameCell) {
      const allCells = Array.from(row.querySelectorAll('td'));
      const cbIndex  = allCells.indexOf(checkbox.closest('td'));
      if (cbIndex !== -1) {
        nameCell = allCells[cbIndex + 1] || null;
        descCell = allCells[cbIndex + 2] || null;
      }
    }

    if (!nameCell) return;

    const name     = nameCell.textContent.trim();
    const fullText = (descCell ? descCell.textContent : '') + ' ' + name;

    const propMinAge = getMinAge(fullText);
    const propBeds   = getBedrooms(fullText);

    if (!allowedAgeRestrictions.includes(propMinAge))                         { ineligible++; return; }
    if (propBeds.length > 0 && !propBeds.some(b => eligibleBeds.includes(b))) { ineligible++; return; }

    if (!checkbox.checked) checkbox.click();
    affected++;
    affectedNames.push(name);
  });

  return { affected, skipped, ineligible, affectedNames };
}
