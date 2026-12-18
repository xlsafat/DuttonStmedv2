/*
 * Simple internal staff roster. No backend: the editable roster is saved to
 * this browser's localStorage only (per the "single device" choice), and
 * the "Get view-only link" button works by encoding the current
 * assignments directly into the URL itself (base64url in a query param) --
 * so anyone who opens that link sees a snapshot of the roster with no
 * server needed, but it's frozen at the moment the link was made, not live.
 */
(function () {
  'use strict';

  var STORAGE_KEY_STAFF = 'dsmp-roster-staff';
  var STORAGE_KEY_ASSIGNMENTS = 'dsmp-roster-assignments';
  var STORAGE_KEY_COLORS = 'dsmp-roster-colors';
  var STORAGE_KEY_TIMES = 'dsmp-roster-times';
  var STORAGE_KEY_WEEK = 'dsmp-roster-week';

  var SHIFTS = [
    { id: 'mon-am', day: 'Monday', label: '9:00 AM – 5:00 PM', period: 'am' },
    { id: 'mon-pm', day: 'Monday', label: '5:00 PM – 11:00 PM', period: 'pm' },
    { id: 'tue-am', day: 'Tuesday', label: '9:00 AM – 5:00 PM', period: 'am' },
    { id: 'tue-pm', day: 'Tuesday', label: '5:00 PM – 11:00 PM', period: 'pm' },
    { id: 'wed-am', day: 'Wednesday', label: '9:00 AM – 5:00 PM', period: 'am' },
    { id: 'wed-pm', day: 'Wednesday', label: '5:00 PM – 11:00 PM', period: 'pm' },
    { id: 'thu-am', day: 'Thursday', label: '9:00 AM – 5:00 PM', period: 'am' },
    { id: 'thu-pm', day: 'Thursday', label: '5:00 PM – 11:00 PM', period: 'pm' },
    { id: 'fri-am', day: 'Friday', label: '9:00 AM – 5:00 PM', period: 'am' },
    { id: 'fri-pm', day: 'Friday', label: '5:00 PM – 11:00 PM', period: 'pm' },
    { id: 'sat', day: 'Saturday', label: '8:00 AM – 3:00 PM', period: 'weekend' },
    { id: 'sun', day: 'Sunday', label: '8:00 AM – 3:00 PM', period: 'weekend' }
  ];

  var DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

  // A fixed palette (each checked for readable white text) so every staff
  // member gets their own consistent colour, the same wherever they appear.
  var STAFF_COLORS = [
    '#2563eb', '#0f766e', '#c2410c', '#4338ca', '#047857',
    '#be123c', '#0e7490', '#a21caf', '#475569', '#b91c1c'
  ];

  function colorForStaff(name) {
    if (customColors[name]) return customColors[name];
    // FNV-1a hash -- a plain "hash*31 + charCode" degenerates badly when
    // reduced mod 10 (31 is congruent to 1 mod 10), clustering most names
    // onto a single colour. This mixes much more evenly.
    var hash = 2166136261;
    for (var i = 0; i < name.length; i++) {
      hash ^= name.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    hash = hash >>> 0;
    return STAFF_COLORS[hash % STAFF_COLORS.length];
  }

  function shiftLabel(shift) {
    return customTimes[shift.id] || shift.label;
  }

  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // dayIndex: 0 = Monday (the date picked in "Week starting") ... 6 = Sunday.
  function formatDayDate(dayIndex) {
    if (!weekStart) return '';
    var parts = weekStart.split('-');
    var y = Number(parts[0]), m = Number(parts[1]), d = Number(parts[2]);
    if (!y || !m || !d) return '';
    var date = new Date(y, m - 1, d + dayIndex);
    return date.getDate() + ' ' + MONTH_NAMES[date.getMonth()];
  }

  // ---- colour swatch picker (fixed palette -- no free-form colour choice) ----

  var colorPopover = null;
  var colorPopoverTarget = null; // name currently being recoloured

  function ensureColorPopover() {
    if (colorPopover) return colorPopover;
    colorPopover = document.createElement('div');
    colorPopover.className = 'color-popover';
    colorPopover.hidden = true;
    colorPopover.addEventListener('click', function (e) { e.stopPropagation(); });

    STAFF_COLORS.forEach(function (hex) {
      var swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'color-swatch-btn';
      swatch.style.background = hex;
      swatch.setAttribute('aria-label', 'Choose colour ' + hex);
      swatch.addEventListener('click', function (e) {
        e.stopPropagation();
        if (colorPopoverTarget) {
          customColors[colorPopoverTarget] = hex;
          saveLocal();
        }
        hideColorPopover();
        renderAll();
      });
      colorPopover.appendChild(swatch);
    });

    document.body.appendChild(colorPopover);
    document.addEventListener('click', hideColorPopover);
    return colorPopover;
  }

  function hideColorPopover() {
    if (colorPopover) colorPopover.hidden = true;
    colorPopoverTarget = null;
  }

  function showColorPopoverFor(name, anchorEl) {
    var popover = ensureColorPopover();
    colorPopoverTarget = name;
    var rect = anchorEl.getBoundingClientRect();
    popover.style.top = (rect.bottom + window.scrollY + 6) + 'px';
    popover.style.left = (rect.left + window.scrollX) + 'px';
    popover.hidden = false;
  }

  var selectedStaff = null; // name currently selected for click-to-assign
  var isReadOnly = false;
  var staff = [];
  var assignments = {};
  var customColors = {}; // name -> admin-chosen hex colour override
  var customTimes = {}; // shiftId -> admin-edited time label override
  var weekStart = ''; // ISO date (YYYY-MM-DD) of the Monday this roster covers
  var activeFilter = ''; // name currently filtered to, '' = show everyone

  function initials(name) {
    var words = name.trim().split(/\s+/).filter(function (w) {
      return w && /[A-Za-z0-9]/.test(w);
    });
    if (words.length === 0) return '?';
    if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
    return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  }

  // ---- storage ----

  function loadLocal() {
    try {
      staff = JSON.parse(localStorage.getItem(STORAGE_KEY_STAFF) || '[]');
    } catch (e) {
      staff = [];
    }
    try {
      assignments = JSON.parse(localStorage.getItem(STORAGE_KEY_ASSIGNMENTS) || '{}');
    } catch (e) {
      assignments = {};
    }
    try {
      customColors = JSON.parse(localStorage.getItem(STORAGE_KEY_COLORS) || '{}');
    } catch (e) {
      customColors = {};
    }
    try {
      customTimes = JSON.parse(localStorage.getItem(STORAGE_KEY_TIMES) || '{}');
    } catch (e) {
      customTimes = {};
    }
    weekStart = localStorage.getItem(STORAGE_KEY_WEEK) || '';
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY_STAFF, JSON.stringify(staff));
      localStorage.setItem(STORAGE_KEY_ASSIGNMENTS, JSON.stringify(assignments));
      localStorage.setItem(STORAGE_KEY_COLORS, JSON.stringify(customColors));
      localStorage.setItem(STORAGE_KEY_TIMES, JSON.stringify(customTimes));
      localStorage.setItem(STORAGE_KEY_WEEK, weekStart);
    } catch (e) {
      /* localStorage unavailable (private browsing, etc.) -- roster just won't persist */
    }
  }

  // ---- base64url encode/decode for the share link ----

  function encodeState(obj) {
    var json = JSON.stringify(obj);
    var b64 = btoa(unescape(encodeURIComponent(json)));
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function decodeState(str) {
    var b64 = str.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var json = decodeURIComponent(escape(atob(b64)));
    return JSON.parse(json);
  }

  // ---- rendering ----

  function renderStaffPool() {
    var pool = document.getElementById('staff-pool');
    var emptyNote = document.getElementById('staff-empty-note');
    pool.innerHTML = '';

    emptyNote.hidden = staff.length > 0;

    staff.forEach(function (name) {
      var chip = document.createElement('div');
      chip.className = 'staff-chip';
      chip.draggable = true;
      chip.dataset.name = name;
      if (name === selectedStaff) chip.classList.add('is-selected');

      if (name === activeFilter) chip.classList.add('is-filter-match');

      var main = document.createElement('span');
      main.className = 'chip-main';

      var avatarWrap = document.createElement('button');
      avatarWrap.type = 'button';
      avatarWrap.className = 'staff-avatar-wrap';
      avatarWrap.title = "Click to change " + name + "'s colour";
      avatarWrap.setAttribute('aria-label', "Change " + name + "'s colour");
      avatarWrap.addEventListener('click', function (e) {
        e.stopPropagation();
        if (colorPopoverTarget === name && colorPopover && !colorPopover.hidden) {
          hideColorPopover();
        } else {
          showColorPopoverFor(name, avatarWrap);
        }
      });

      var avatar = document.createElement('span');
      avatar.className = 'staff-avatar';
      avatar.textContent = initials(name);
      avatar.style.background = colorForStaff(name);
      avatarWrap.appendChild(avatar);

      var colorBadge = document.createElement('span');
      colorBadge.className = 'color-edit-badge';
      colorBadge.innerHTML = '<i class="icofont-paint-brush"></i>';
      colorBadge.setAttribute('aria-hidden', 'true');
      avatarWrap.appendChild(colorBadge);

      main.appendChild(avatarWrap);

      var label = document.createElement('span');
      label.className = 'chip-name';
      label.textContent = name;
      main.appendChild(label);

      chip.appendChild(main);

      var shiftCount = Object.keys(assignments).filter(function (shiftId) {
        return assignments[shiftId] === name;
      }).length;
      if (shiftCount > 0) {
        var countBadge = document.createElement('span');
        countBadge.className = 'shift-count-badge';
        countBadge.textContent = shiftCount;
        countBadge.setAttribute('aria-label', shiftCount + ' shift' + (shiftCount === 1 ? '' : 's') + ' assigned');
        chip.appendChild(countBadge);
      }

      var removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'remove-staff';
      removeBtn.textContent = '✕';
      removeBtn.setAttribute('aria-label', 'Remove ' + name);
      removeBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        staff = staff.filter(function (n) { return n !== name; });
        Object.keys(assignments).forEach(function (shiftId) {
          if (assignments[shiftId] === name) delete assignments[shiftId];
        });
        if (selectedStaff === name) selectedStaff = null;
        if (colorPopoverTarget === name) hideColorPopover();
        saveLocal();
        renderAll();
      });
      chip.appendChild(removeBtn);

      chip.addEventListener('click', function () {
        selectedStaff = selectedStaff === name ? null : name;
        renderStaffPool();
      });

      chip.addEventListener('dragstart', function (e) {
        e.dataTransfer.setData('text/plain', name);
        e.dataTransfer.effectAllowed = 'move';
      });

      pool.appendChild(chip);
    });
  }

  function renderShiftGrid() {
    var container = document.getElementById('roster-days');
    container.innerHTML = '';

    DAY_ORDER.forEach(function (day, dayIndex) {
      var dayShifts = SHIFTS.filter(function (s) { return s.day === day; });
      var col = document.createElement('div');
      col.className = 'day-column';

      var heading = document.createElement('h3');
      heading.textContent = day + ' ';
      var dateLabel = formatDayDate(dayIndex);
      if (dateLabel) {
        var dateSpan = document.createElement('span');
        dateSpan.className = 'day-date';
        dateSpan.textContent = dateLabel;
        heading.appendChild(dateSpan);
      }
      col.appendChild(heading);

      var dayHasMatch = false;

      dayShifts.forEach(function (shift) {
        var slot = document.createElement('div');
        slot.className = 'shift-slot';
        slot.dataset.shiftId = shift.id;
        slot.dataset.period = shift.period;

        var assignedName = assignments[shift.id];

        if (activeFilter) {
          if (assignedName === activeFilter) {
            slot.classList.add('is-filter-match');
            dayHasMatch = true;
          } else {
            slot.classList.add('is-filter-hidden');
          }
        }

        var label = document.createElement('div');
        label.className = 'shift-label';
        label.innerHTML = '<i class="icofont-clock-time"></i>';

        var labelText = document.createElement('span');
        labelText.className = 'shift-label-text';
        labelText.textContent = shiftLabel(shift);
        label.appendChild(labelText);

        if (!isReadOnly) {
          var editTimeBtn = document.createElement('button');
          editTimeBtn.type = 'button';
          editTimeBtn.className = 'edit-time-btn';
          editTimeBtn.innerHTML = '<i class="icofont-pencil-alt-2"></i>';
          editTimeBtn.setAttribute('aria-label', 'Edit time for ' + shift.day + ' ' + shift.label);
          editTimeBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            startEditingTime(shift, slot);
          });
          label.appendChild(editTimeBtn);
        }

        slot.appendChild(label);

        var dropZone = document.createElement('div');
        dropZone.className = 'drop-zone';
        if (assignedName) {
          var assignedChip = document.createElement('div');
          assignedChip.className = 'assigned-chip';
          assignedChip.draggable = !isReadOnly;
          assignedChip.style.background = colorForStaff(assignedName);

          var assignedMain = document.createElement('span');
          assignedMain.className = 'chip-main';

          var assignedAvatar = document.createElement('span');
          assignedAvatar.className = 'staff-avatar';
          assignedAvatar.textContent = initials(assignedName);
          assignedMain.appendChild(assignedAvatar);

          var nameSpan = document.createElement('span');
          nameSpan.className = 'chip-name';
          nameSpan.textContent = assignedName;
          assignedMain.appendChild(nameSpan);

          assignedChip.appendChild(assignedMain);

          if (!isReadOnly) {
            var unassignBtn = document.createElement('button');
            unassignBtn.type = 'button';
            unassignBtn.className = 'unassign';
            unassignBtn.textContent = '✕';
            unassignBtn.setAttribute('aria-label', 'Unassign ' + assignedName);
            unassignBtn.addEventListener('click', function (e) {
              e.stopPropagation();
              delete assignments[shift.id];
              saveLocal();
              renderAll();
            });
            assignedChip.appendChild(unassignBtn);

            assignedChip.addEventListener('dragstart', function (e) {
              e.dataTransfer.setData('text/plain', assignedName);
              e.dataTransfer.setData('application/x-from-shift', shift.id);
              e.dataTransfer.effectAllowed = 'move';
            });
          }

          dropZone.appendChild(assignedChip);
        } else if (!isReadOnly) {
          var placeholder = document.createElement('span');
          placeholder.className = 'drop-zone-placeholder';
          placeholder.textContent = 'Unassigned';
          dropZone.appendChild(placeholder);
        }

        if (!isReadOnly) {
          dropZone.addEventListener('dragover', function (e) {
            e.preventDefault();
            slot.classList.add('is-dragover');
          });
          dropZone.addEventListener('dragleave', function () {
            slot.classList.remove('is-dragover');
          });
          dropZone.addEventListener('drop', function (e) {
            e.preventDefault();
            slot.classList.remove('is-dragover');
            var name = e.dataTransfer.getData('text/plain');
            var fromShift = e.dataTransfer.getData('application/x-from-shift');
            if (!name) return;
            if (fromShift) delete assignments[fromShift];
            assignments[shift.id] = name;
            saveLocal();
            renderAll();
          });

          slot.addEventListener('click', function () {
            if (!selectedStaff) return;
            assignments[shift.id] = selectedStaff;
            selectedStaff = null;
            saveLocal();
            renderAll();
          });
        }

        slot.appendChild(dropZone);
        col.appendChild(slot);
      });

      if (activeFilter && !dayHasMatch) {
        col.classList.add('is-filter-hidden');
      }

      container.appendChild(col);
    });
  }

  function startEditingTime(shift, slot) {
    var labelDiv = slot.querySelector('.shift-label');
    labelDiv.innerHTML = '';

    var icon = document.createElement('i');
    icon.className = 'icofont-clock-time';
    labelDiv.appendChild(icon);

    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'time-edit-input';
    input.maxLength = 40;
    input.value = shiftLabel(shift);
    labelDiv.appendChild(input);

    var committed = false;
    function commit() {
      if (committed) return;
      committed = true;
      var val = input.value.trim();
      if (val && val !== shift.label) {
        customTimes[shift.id] = val;
      } else {
        delete customTimes[shift.id];
      }
      saveLocal();
      renderAll();
    }

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        committed = true; // discard
        renderAll();
      }
    });
    input.addEventListener('blur', commit);
    input.focus();
    input.select();
  }

  function renderStaffFilterOptions() {
    var select = document.getElementById('staff-filter-select');
    if (!select) return;

    var names = {};
    staff.forEach(function (n) { names[n] = true; });
    Object.keys(assignments).forEach(function (id) {
      if (assignments[id]) names[assignments[id]] = true;
    });
    var sorted = Object.keys(names).sort(function (a, b) { return a.localeCompare(b); });

    if (sorted.indexOf(activeFilter) === -1) activeFilter = '';

    select.innerHTML = '';
    var allOption = document.createElement('option');
    allOption.value = '';
    allOption.textContent = 'All staff';
    select.appendChild(allOption);

    sorted.forEach(function (name) {
      var opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    });
    select.value = activeFilter;
  }

  function renderAll() {
    renderStaffFilterOptions();
    renderShiftGrid();
    if (!isReadOnly) renderStaffPool();
  }

  // ---- actions ----

  function addStaff(name) {
    name = name.trim();
    if (!name || staff.indexOf(name) !== -1) return;
    staff.push(name);
    saveLocal();
    renderAll();
  }

  function clearAssignments() {
    assignments = {};
    saveLocal();
    renderAll();
  }

  function buildShareLink() {
    var encoded = encodeState({ a: assignments, c: customColors, t: customTimes, w: weekStart });
    var url = location.origin + location.pathname + '?view=' + encoded;
    var box = document.getElementById('share-link-box');
    var input = document.getElementById('share-link-input');
    input.value = url;
    box.hidden = false;
    input.focus();
    input.select();
  }

  function copyShareLink() {
    var input = document.getElementById('share-link-input');
    input.select();
    try {
      navigator.clipboard.writeText(input.value);
    } catch (e) {
      document.execCommand('copy');
    }
    var btn = document.getElementById('copy-link-btn');
    var original = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(function () { btn.textContent = original; }, 1500);
  }

  // ---- init ----

  function init() {
    var params = new URLSearchParams(location.search);
    var viewData = params.get('view');

    if (viewData) {
      try {
        var decoded = decodeState(viewData);
        assignments = decoded.a || {};
        customColors = decoded.c || {};
        customTimes = decoded.t || {};
        weekStart = decoded.w || '';
        isReadOnly = true;
      } catch (e) {
        isReadOnly = false;
        loadLocal();
      }
    } else {
      loadLocal();
    }

    var weekInput = document.getElementById('week-start-input');
    weekInput.value = weekStart;

    if (isReadOnly) {
      document.body.classList.add('is-readonly');
      document.getElementById('readonly-note').hidden = false;
      document.getElementById('roster-subtitle').textContent = 'A read-only view of this week\'s schedule.';
      weekInput.tabIndex = -1;
      if (!weekStart) {
        document.querySelector('.week-picker').style.display = 'none';
      }
    } else {
      weekInput.addEventListener('input', function () {
        weekStart = weekInput.value;
        saveLocal();
        renderShiftGrid();
      });

      document.getElementById('staff-add-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var input = document.getElementById('staff-name-input');
        addStaff(input.value);
        input.value = '';
        input.focus();
      });

      document.getElementById('clear-roster-btn').addEventListener('click', function () {
        clearAssignments();
      });

      document.getElementById('share-link-btn').addEventListener('click', buildShareLink);
      document.getElementById('copy-link-btn').addEventListener('click', copyShareLink);
    }

    document.getElementById('staff-filter-select').addEventListener('change', function (e) {
      activeFilter = e.target.value;
      renderShiftGrid();
    });

    renderAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
