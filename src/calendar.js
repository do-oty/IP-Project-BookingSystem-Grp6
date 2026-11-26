
export function filterAdminLedgerSearch(id) {
  const searchInput = document.getElementById('admin-search-input');
  if (searchInput) {
    searchInput.value = id;
    filterAdminLedger();
  }
}
import Chart from 'chart.js/auto';
// ===================================================
// K-SOUNDRENTALS — Availability Calendar Module
// ===================================================

import {
  getBlockedDatesFromDB,
  syncBlockedDateToDB,
  getBookingsFromDB,
  cancelBookingInDB,
  reactivateBookingInDB,
  updateBookingStatusInDB,
  deleteBookingFromDB,
  isSupabaseConfigured,
  adminSignIn,
  adminSignOut,
  getAdminSession,
  subscribeToBookingChanges
} from './db.js';
import { exportBookingsCsv as runExportBookingsCsv } from './admin-export.js';
import { findPackageByLabel, pesoIconSvg, escapeHtml, sanitizeHttpUrl } from './packages.js';

let isAdmin = false;
let selectedDate = null;
let currentYear = new Date().getFullYear();
let currentMonth = new Date().getMonth();
let blockedDates = [];

export function getBlockedDates() {
  return blockedDates;
}

export function isBlocked(dateStr) {
  return blockedDates.includes(dateStr);
}

export async function blockDateLocally(dateStr) {
  if (!dateStr) return;
  if (!blockedDates.includes(dateStr)) {
    blockedDates.push(dateStr);
    renderCalendar(currentYear, currentMonth);
    await syncBlockedDateToDB(dateStr, true);
  }
}

export async function syncBlockedDatesFromServer() {
  try {
    blockedDates = await getBlockedDatesFromDB();
    renderCalendar(currentYear, currentMonth);
  } catch (err) {
    console.error('[K-SoundRentals] Calendar sync error:', err);
  }
}

export async function toggleBlock(dateStr) {
  const idx = blockedDates.indexOf(dateStr);
  const willBlock = idx === -1;

  if (willBlock) {
    blockedDates.push(dateStr);
  } else {
    blockedDates.splice(idx, 1);
  }

  renderCalendar(currentYear, currentMonth);
  await syncBlockedDateToDB(dateStr, willBlock);
}

export function renderCalendar(year, month) {
  currentYear = year;
  currentMonth = month;

  const root = document.getElementById('calendar-root');
  if (!root) return;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const monthNames = [
    'January', 'February', 'March', 'April',
    'May', 'June', 'July', 'August',
    'September', 'October', 'November', 'December'
  ];

  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const prevYear = month === 0 ? year - 1 : year;
  const prevMonth = month === 0 ? 11 : month - 1;
  const nextYear = month === 11 ? year + 1 : year;
  const nextMonth = month === 11 ? 0 : month + 1;

  let html = `
    <div class="cal-nav">
      <button type="button" class="cal-nav-btn" onclick="renderCalendar(${prevYear}, ${prevMonth})" aria-label="Previous Month">
        <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="15 18 9 12 15 6"/></svg>
      </button>
      <strong class="cal-month-title">${monthNames[month]} ${year}</strong>
      <button type="button" class="cal-nav-btn" onclick="renderCalendar(${nextYear}, ${nextMonth})" aria-label="Next Month">
        <svg viewBox="0 0 24 24" width="18" height="18" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="9 18 15 12 9 6"/></svg>
      </button>
    </div>
    <div class="cal-grid">
      <div class="cal-day-name">Su</div>
      <div class="cal-day-name">Mo</div>
      <div class="cal-day-name">Tu</div>
      <div class="cal-day-name">We</div>
      <div class="cal-day-name">Th</div>
      <div class="cal-day-name">Fr</div>
      <div class="cal-day-name">Sa</div>
  `;

  for (let i = 0; i < firstDay; i++) {
    html += `<div class="cal-day empty"></div>`;
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const thisDate = new Date(year, month, d);
    const isPast = thisDate < today;
    const blocked = isBlocked(dateStr);
    const isSelected = dateStr === selectedDate;

    let cls = 'cal-day';
    if (isPast) cls += ' past';
    else if (isSelected) cls += ' selected-day';
    else if (blocked) cls += ' blocked';

    let clickFn = '';
    if (!isPast) {
      if (isAdmin) {
        clickFn = `onclick="toggleBlock('${dateStr}')"`;
      } else if (!blocked) {
        clickFn = `onclick="selectDate('${dateStr}')"`;
      }
    }

    html += `<div class="${cls}" ${clickFn}>${d}</div>`;
  }

  html += `</div>`;
  root.innerHTML = html;
}

export function selectDate(dateStr) {
  selectedDate = dateStr;
  renderCalendar(currentYear, currentMonth);

  // Immediately populate #input-date in the split-screen booking form!
  const dateInput =
    document.getElementById('input-date') || document.getElementById('event-date');

  if (dateInput) {
    dateInput.value = dateStr;
    dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    dateInput.classList.add('input-pulse');
    setTimeout(() => {
      dateInput.classList.remove('input-pulse');
    }, 1000);
  }
}

export function useSelectedDate() {
  if (!selectedDate) {
    alert('Please tap an available date on the calendar first.');
    return;
  }
  selectDate(selectedDate);
  const modal = document.getElementById('calendar-modal');
  if (modal) modal.style.display = 'none';
}

export async function getSavedBookings() {
  return await getBookingsFromDB();
}

export async function deleteSavedBooking(id, dateStr) {
  if (!confirm('Permanently delete this reservation record from Supabase?')) return;
  try {
    const target = cachedBookings.find((b) => b.id === id);
    const theDate = dateStr || (target ? target.date : null);

    await deleteBookingFromDB(id, theDate);
    cachedBookings = cachedBookings.filter((b) => b.id !== id);

    if (theDate) {
      const hasOtherActive = cachedBookings.some(
        (b) => b.date === theDate && b.status !== 'cancelled'
      );
      if (!hasOtherActive) {
        const idx = blockedDates.indexOf(theDate);
        if (idx !== -1) {
          blockedDates.splice(idx, 1);
        }
      }
      renderCalendar(currentYear, currentMonth);
    }

    updateAdminAnalytics(cachedBookings);
    renderFilteredBookingsList();
  } catch (err) {
    alert('Failed to delete reservation: ' + (err.message || 'Error'));
  }
}

export async function cancelSavedBooking(id, dateStr) {
  if (!confirm(`Cancel this reservation? This will reopen ${dateStr} on the Supabase calendar.`)) return;
  await updateBookingStatus(id, 'cancelled', dateStr);
}

export async function reactivateSavedBooking(id, dateStr) {
  await updateBookingStatus(id, 'deposit_verified', dateStr);
}

export function clearAllSavedBookings() {
  alert('Bookings are stored strictly in Supabase. Delete individual records or manage them in your Supabase dashboard.');
}

export async function exportBookingsCsv() {
  return runExportBookingsCsv(getSavedBookings);
}

export const BOOKING_STATUSES = {
  pending_deposit: {
    key: 'pending_deposit',
    label: 'Pending Deposit',
    shortLabel: 'Pending',
    badgeClass: 'status-pending',
    nextAction: 'Verify ₱500 Deposit',
    nextActionHtml: 'Verify <span class="peso-inline">' + pesoIconSvg(12) + '500</span> Deposit',
    nextStatus: 'deposit_verified',
    nextIcon: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>'
  },
  deposit_verified: {
    key: 'deposit_verified',
    label: 'Deposit Verified',
    shortLabel: 'Verified',
    badgeClass: 'status-verified',
    nextAction: 'Mark Out for Delivery',
    nextStatus: 'out_for_delivery',
    nextIcon: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>'
  },
  out_for_delivery: {
    key: 'out_for_delivery',
    label: 'Out for Delivery',
    shortLabel: 'In Transit',
    badgeClass: 'status-transit',
    nextAction: 'Mark Completed',
    nextStatus: 'completed',
    nextIcon: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
  },
  completed: {
    key: 'completed',
    label: 'Completed',
    shortLabel: 'Completed',
    badgeClass: 'status-completed',
    nextAction: null,
    nextStatus: null,
    nextIcon: null
  },
  cancelled: {
    key: 'cancelled',
    label: 'Cancelled',
    shortLabel: 'Cancelled',
    badgeClass: 'status-cancelled',
    nextAction: 'Reactivate Booking',
    nextStatus: 'deposit_verified',
    nextIcon: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>'
  }
};

export function normalizeBookingStatus(status) {
  if (!status) return 'pending_deposit';
  const s = String(status).toLowerCase().trim();
  if (s === 'confirmed' || s === 'deposit_verified' || s === 'verified') return 'deposit_verified';
  if (s === 'out_for_delivery' || s === 'transit' || s === 'in_transit') return 'out_for_delivery';
  if (s === 'completed' || s === 'done') return 'completed';
  if (s === 'cancelled' || s === 'canceled') return 'cancelled';
  if (s === 'pending' || s === 'pending_deposit') return 'pending_deposit';
  return 'pending_deposit';
}

let currentLedgerFilter = 'all';
let currentPackageFilter = 'all';
let currentDateFilter = 'all';
let currentSortFilter = 'newest';
let currentSearchQuery = '';
let cachedBookings = [];

export function setLedgerFilter(filter) {
  currentLedgerFilter = filter;
  document.querySelectorAll('.filter-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.filter === filter);
  });
  renderFilteredBookingsList();
}

export function setPackageFilter(pkg) {
  currentPackageFilter = pkg;
  renderFilteredBookingsList();
}

export function setDateFilter(dateMode) {
  currentDateFilter = dateMode;
  renderFilteredBookingsList();
}

export function setSortFilter(sortMode) {
  currentSortFilter = sortMode;
  renderFilteredBookingsList();
}

export function filterAdminLedger() {
  const searchInput = document.getElementById('admin-search-input');
  currentSearchQuery = (searchInput?.value || '').trim().toLowerCase();
  renderFilteredBookingsList();
}

export function resetAllFilters() {
  currentLedgerFilter = 'all';
  currentPackageFilter = 'all';
  currentDateFilter = 'all';
  currentSortFilter = 'newest';
  currentSearchQuery = '';

  const searchInput = document.getElementById('admin-search-input');
  if (searchInput) searchInput.value = '';

  const pkgSelect = document.getElementById('filter-pkg-select');
  if (pkgSelect) pkgSelect.value = 'all';

  const dateSelect = document.getElementById('filter-date-select');
  if (dateSelect) dateSelect.value = 'all';

  const sortSelect = document.getElementById('filter-sort-select');
  if (sortSelect) sortSelect.value = 'newest';

  document.querySelectorAll('.filter-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.filter === 'all');
  });

  renderFilteredBookingsList();
}


let revenueChartInstance = null;
let statusChartInstance = null;

function updateAdminCharts(bookings, counts, totalContractValue, activeBookings) {
  const revCanvas = document.getElementById('chart-revenue-trends');
  const statusCanvas = document.getElementById('chart-status-distribution');
  if (!revCanvas || !statusCanvas) return;

  // 1. Monthly Revenue & Booking Trajectory
  const now = new Date();
  const currentY = now.getFullYear();
  const currentM = now.getMonth();

  const monthKeysSet = new Set();
  // Window: 2 months back to 3 months forward
  for (let i = -2; i <= 3; i++) {
    const d = new Date(currentY, currentM + i, 1);
    const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    monthKeysSet.add(k);
  }

  // Include any extra months from bookings
  bookings.forEach((b) => {
    if (b.date && b.date.length >= 7) {
      monthKeysSet.add(b.date.substring(0, 7));
    }
  });

  const sortedMonths = Array.from(monthKeysSet).sort();
  const revByMonth = {};
  const countByMonth = {};
  sortedMonths.forEach((m) => {
    revByMonth[m] = 0;
    countByMonth[m] = 0;
  });

  bookings.forEach((b) => {
    if (b.normStatus === 'cancelled') return;
    const m = b.date ? b.date.substring(0, 7) : null;
    if (m && revByMonth.hasOwnProperty(m)) {
      const pkg = findPackageByLabel(b.packageChosen || b.package);
      const rate = pkg ? pkg.price : (Number(b.amountDue || b.amount_due) || 1299);
      revByMonth[m] += rate;
      countByMonth[m] += 1;
    }
  });

  const monthLabels = sortedMonths.map((mStr) => {
    const parts = mStr.split('-').map(Number);
    const d = new Date(parts[0], parts[1] - 1, 1);
    return d.toLocaleDateString('en-PH', { month: 'short', year: '2-digit' });
  });

  const revenueData = sortedMonths.map((m) => revByMonth[m]);
  const bookingData = sortedMonths.map((m) => countByMonth[m]);

  if (revenueChartInstance) {
    try { revenueChartInstance.destroy(); } catch (e) {}
    revenueChartInstance = null;
  }

  const ctxRev = revCanvas.getContext('2d');
  revenueChartInstance = new Chart(ctxRev, {
    type: 'line',
    data: {
      labels: monthLabels,
      datasets: [
        {
          label: 'Gross Revenue (₱)',
          data: revenueData,
          borderColor: '#ff8c00',
          backgroundColor: 'rgba(255, 140, 0, 0.16)',
          borderWidth: 2.5,
          pointBackgroundColor: '#ff8c00',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 1.5,
          pointRadius: 4,
          pointHoverRadius: 6,
          fill: true,
          tension: 0.35,
          yAxisID: 'yRevenue'
        },
        {
          label: 'Bookings',
          data: bookingData,
          borderColor: '#06b6d4',
          backgroundColor: 'rgba(6, 182, 212, 0.1)',
          borderWidth: 2,
          borderDash: [5, 5],
          pointBackgroundColor: '#06b6d4',
          pointBorderColor: '#ffffff',
          pointBorderWidth: 1.5,
          pointRadius: 3.5,
          pointHoverRadius: 5.5,
          fill: false,
          tension: 0.3,
          yAxisID: 'yCount'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index',
        intersect: false
      },
      plugins: {
        legend: {
          display: false
        },
        tooltip: {
          backgroundColor: 'rgba(15, 23, 42, 0.94)',
          titleColor: '#ffffff',
          bodyColor: '#cbd5e1',
          borderColor: 'rgba(255, 255, 255, 0.12)',
          borderWidth: 1,
          padding: 12,
          boxPadding: 6,
          usePointStyle: true,
          callbacks: {
            label(context) {
              if (context.datasetIndex === 0) {
                return ' Gross Revenue: ₱' + Number(context.raw).toLocaleString();
              }
              return ' Reservations: ' + context.raw;
            }
          }
        }
      },
      scales: {
        x: {
          grid: {
            color: 'rgba(255, 255, 255, 0.04)',
            drawTicks: false
          },
          ticks: {
            color: '#94a3b8',
            font: {
              family: "'Plus Jakarta Sans', sans-serif",
              size: 11.5
            },
            padding: 8
          }
        },
        yRevenue: {
          type: 'linear',
          position: 'left',
          beginAtZero: true,
          grid: {
            color: 'rgba(255, 255, 255, 0.05)'
          },
          ticks: {
            color: '#ff8c00',
            font: {
              family: "'Plus Jakarta Sans', sans-serif",
              size: 11
            },
            padding: 8,
            callback(val) {
              return '₱' + Number(val).toLocaleString();
            }
          }
        },
        yCount: {
          type: 'linear',
          position: 'right',
          beginAtZero: true,
          grid: {
            drawOnChartArea: false
          },
          ticks: {
            color: '#06b6d4',
            stepSize: 1,
            precision: 0,
            font: {
              family: "'Plus Jakarta Sans', sans-serif",
              size: 11
            },
            padding: 8
          }
        }
      }
    }
  });

  // Footer metric pills for Chart 1
  const avgVal = activeBookings.length ? Math.round(totalContractValue / activeBookings.length) : 0;
  const activeRatio = bookings.length ? Math.round((activeBookings.length / bookings.length) * 100) : 0;
  const avgValEl = document.getElementById('graph-stat-avg-val');
  const convEl = document.getElementById('graph-stat-conversion');
  if (avgValEl) avgValEl.innerHTML = '<span class="peso-inline">' + pesoIconSvg(14) + avgVal.toLocaleString() + '</span>';
  if (convEl) convEl.textContent = activeRatio + '% active';

  // 2. Status Pipeline Doughnut
  if (statusChartInstance) {
    try { statusChartInstance.destroy(); } catch (e) {}
    statusChartInstance = null;
  }

  const hasAnyBookings = counts.all > 0;
  const doughnutLabels = ['Pending Deposit', 'Deposit Verified', 'In Transit', 'Completed', 'Cancelled'];
  const doughnutData = hasAnyBookings
    ? [counts.pending_deposit, counts.deposit_verified, counts.out_for_delivery, counts.completed, counts.cancelled]
    : [1];
  const doughnutColors = hasAnyBookings
    ? ['#f59e0b', '#10b981', '#06b6d4', '#8b5cf6', '#f43f5e']
    : ['rgba(255, 255, 255, 0.1)'];

  const ctxStatus = statusCanvas.getContext('2d');
  statusChartInstance = new Chart(ctxStatus, {
    type: 'doughnut',
    data: {
      labels: hasAnyBookings ? doughnutLabels : ['No Reservations'],
      datasets: [
        {
          data: doughnutData,
          backgroundColor: doughnutColors,
          borderColor: '#09090f',
          borderWidth: 2.5,
          hoverOffset: 6
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '66%',
      plugins: {
        legend: {
          display: false
        },
        tooltip: {
          enabled: hasAnyBookings,
          backgroundColor: 'rgba(15, 23, 42, 0.94)',
          borderColor: 'rgba(255, 255, 255, 0.12)',
          borderWidth: 1,
          padding: 10,
          callbacks: {
            label(context) {
              const count = context.raw;
              const total = counts.all || 1;
              const pct = Math.round((count / total) * 100);
              return ' ' + context.label + ': ' + count + ' (' + pct + '%)';
            }
          }
        }
      }
    }
  });

  // Custom Legend & Total Badge for Chart 2
  const totalBadgeEl = document.getElementById('graph-total-status-badge');
  if (totalBadgeEl) totalBadgeEl.textContent = counts.all + ' Total';

  const customLegendEl = document.getElementById('graph-custom-legend');
  if (customLegendEl) {
    const statusMeta = [
      { label: 'Pending', count: counts.pending_deposit, color: '#f59e0b' },
      { label: 'Verified', count: counts.deposit_verified, color: '#10b981' },
      { label: 'In Transit', count: counts.out_for_delivery, color: '#06b6d4' },
      { label: 'Completed', count: counts.completed, color: '#8b5cf6' },
      { label: 'Cancelled', count: counts.cancelled, color: '#f43f5e' }
    ];
    customLegendEl.innerHTML = statusMeta
      .map(
        (s) =>
          '<div class="graph-legend-item">' +
          '<span class="legend-color-dot" style="background:' + s.color + ';"></span>' +
          '<span>' + s.label + '</span>' +
          '<strong class="legend-count-val">' + s.count + '</strong>' +
          '</div>'
      )
      .join('');
  }
}

function updateAdminAnalytics(bookings) {
  const normalized = bookings.map((b) => ({
    ...b,
    normStatus: normalizeBookingStatus(b.status)
  }));

  const todayStr = new Date().toLocaleDateString('en-CA');
  const currentBookings = normalized.filter((b) => !b.date || b.date >= todayStr);

  const counts = {
    all: normalized.length,
    pending_deposit: normalized.filter((b) => b.normStatus === 'pending_deposit').length,
    deposit_verified: normalized.filter((b) => b.normStatus === 'deposit_verified').length,
    out_for_delivery: normalized.filter((b) => b.normStatus === 'out_for_delivery').length,
    completed: normalized.filter((b) => b.normStatus === 'completed').length,
    cancelled: normalized.filter((b) => b.normStatus === 'cancelled').length
  };

  // Badge counts on filter pills only count current/upcoming bookings (exclude old past dates)
  const currentCounts = {
    all: currentBookings.length,
    pending_deposit: currentBookings.filter((b) => b.normStatus === 'pending_deposit').length,
    deposit_verified: currentBookings.filter((b) => b.normStatus === 'deposit_verified').length,
    out_for_delivery: currentBookings.filter((b) => b.normStatus === 'out_for_delivery').length,
    completed: counts.completed,
    cancelled: counts.cancelled
  };

  // Update filter pill counts
  const countAll = document.getElementById('count-all');
  const countPending = document.getElementById('count-pending');
  const countVerified = document.getElementById('count-verified');
  const countTransit = document.getElementById('count-transit');
  const countCompleted = document.getElementById('count-completed');
  const countCancelled = document.getElementById('count-cancelled');

  if (countAll) countAll.textContent = currentCounts.all;
  if (countPending) countPending.textContent = currentCounts.pending_deposit;
  if (countVerified) countVerified.textContent = currentCounts.deposit_verified;
  if (countTransit) countTransit.textContent = currentCounts.out_for_delivery;
  if (countCompleted) countCompleted.textContent = currentCounts.completed;
  if (countCancelled) countCancelled.textContent = currentCounts.cancelled;

  const activeBookings = normalized.filter((b) => b.normStatus !== 'cancelled');
  const upcoming = activeBookings
    .filter((b) => b.date && b.date >= todayStr && b.normStatus !== 'completed')
    .sort((a, b) => a.date.localeCompare(b.date));

  let totalContractValue = 0;
  const pkgCounts = {};

  activeBookings.forEach((b) => {
    const pkg = findPackageByLabel(b.packageChosen || b.package);
    const rate = pkg ? pkg.price : (Number(b.amountDue || b.amount_due) || 1299);
    totalContractValue += rate;
    const tier = pkg ? pkg.tier : (b.packageChosen || b.package || 'Full Karaoke');
    pkgCounts[tier] = (pkgCounts[tier] || 0) + 1;
  });

  let topPkgName = 'None';
  let maxCount = 0;
  for (const [tier, count] of Object.entries(pkgCounts)) {
    if (count > maxCount) {
      maxCount = count;
      topPkgName = tier;
    }
  }

  const elTotal = document.getElementById('stat-total-bookings');
  const elSubTotal = document.getElementById('stat-sub-bookings');
  const elUpcoming = document.getElementById('stat-upcoming');
  const elSubUpcoming = document.getElementById('stat-sub-upcoming');
  const elContract = document.getElementById('stat-contract-val');
  const elTopPkg = document.getElementById('stat-top-pkg');
  const elSubTopPkg = document.getElementById('stat-sub-top-pkg');

  if (elTotal) elTotal.textContent = counts.all;
  if (elSubTotal) {
    elSubTotal.textContent = `${counts.pending_deposit} pending • ${counts.deposit_verified} verified • ${counts.completed} completed`;
  }
  if (elUpcoming) elUpcoming.textContent = upcoming.length;
  if (elSubUpcoming) {
    elSubUpcoming.textContent = upcoming.length
      ? `Next: ${new Date(upcoming[0].date + 'T00:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' })}`
      : 'No upcoming events';
  }
  if (elContract) elContract.innerHTML = `<span class="peso-inline">${pesoIconSvg(22)}${totalContractValue.toLocaleString()}</span>`;
  if (elTopPkg) elTopPkg.textContent = topPkgName;
  if (elSubTopPkg) elSubTopPkg.textContent = maxCount > 0 ? `${maxCount} reservations` : 'Awaiting bookings';

  // Render and sync responsive Chart.js analytics graphs
  updateAdminCharts(normalized, counts, totalContractValue, activeBookings);

  const navCountAll = document.getElementById('nav-count-all');
  if (navCountAll) {
    navCountAll.textContent = currentCounts.pending_deposit;
    navCountAll.style.display = currentCounts.pending_deposit > 0 ? 'inline-flex' : 'none';
  }

  const upcomingContainer = document.getElementById('overview-upcoming-container');
  if (upcomingContainer) {
    if (upcoming.length === 0) {
      upcomingContainer.innerHTML = `
        <div class="overview-empty-schedule">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>
          <span>No upcoming reservations scheduled. All active bookings are fulfilled.</span>
        </div>
      `;
    } else {
      const nextList = upcoming.slice(0, 4);
      upcomingContainer.innerHTML = `
        <div class="upcoming-table">
          <div class="upcoming-table-row upcoming-head">
            <span>Event Date</span>
            <span>Customer</span>
            <span>Package</span>
            <span>Contact</span>
            <span>Status</span>
            <span></span>
          </div>
          ${nextList.map((b) => {
            const st = BOOKING_STATUSES[b.normStatus] || BOOKING_STATUSES.pending_deposit;
            const pkg = findPackageByLabel(b.packageChosen || b.package);
            const pkgName = pkg ? pkg.tier : (b.packageChosen || b.package || 'Full Karaoke');
            const dateFmt = new Date(b.date + 'T00:00:00').toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
            return `
              <div class="upcoming-table-row">
                <span class="cell-date"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>${dateFmt}</span>
                <strong class="cell-name">${b.name || 'Client'}</strong>
                <span class="cell-pkg">${pkgName}</span>
                <span class="cell-phone">${b.phone || '—'}</span>
                <span class="admin-status-badge ${st.badgeClass}"><span class="status-indicator"></span>${st.shortLabel}</span>
                <span class="cell-action">
                  <button type="button" class="btn-compact-sm" onclick="window.switchAdminPage('view-ledger'); window.filterAdminLedgerSearch('${b.id}')">Manage</button>
                </span>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }
  }

}

function renderFilteredBookingsList() {
  const container = document.getElementById('admin-bookings-list');
  if (!container) return;

  let list = cachedBookings.map((b) => ({
    ...b,
    normStatus: normalizeBookingStatus(b.status)
  }));

  // 1. Status Filter
  if (currentLedgerFilter !== 'all') {
    list = list.filter((b) => b.normStatus === currentLedgerFilter);
  }

  // 2. Package Filter
  if (currentPackageFilter !== 'all') {
    list = list.filter((b) => {
      const pkg = findPackageByLabel(b.packageChosen || b.package);
      const tier = pkg ? pkg.tier : (b.packageChosen || b.package || '');
      return tier.toLowerCase() === currentPackageFilter.toLowerCase();
    });
  }

  // 3. Date Window Filter
  if (currentDateFilter !== 'all') {
    const todayStr = new Date().toLocaleDateString('en-CA');
    const thisMonthStr = todayStr.substring(0, 7);

    if (currentDateFilter === 'upcoming') {
      list = list.filter((b) => b.date && b.date >= todayStr && b.normStatus !== 'completed' && b.normStatus !== 'cancelled');
    } else if (currentDateFilter === 'today') {
      list = list.filter((b) => b.date === todayStr);
    } else if (currentDateFilter === 'this_month') {
      list = list.filter((b) => b.date && b.date.startsWith(thisMonthStr));
    } else if (currentDateFilter === 'past') {
      list = list.filter((b) => b.date && (b.date < todayStr || b.normStatus === 'completed'));
    }
  }

  // 4. Text Search Query
  if (currentSearchQuery) {
    const q = currentSearchQuery;
    list = list.filter((b) => {
      const statusMeta = BOOKING_STATUSES[b.normStatus] || {};
      return (
        (b.id || '').toLowerCase().includes(q) ||
        (b.name || '').toLowerCase().includes(q) ||
        (b.phone || '').includes(q) ||
        (b.fb_name || b.fbName || '').toLowerCase().includes(q) ||
        (b.packageChosen || b.package || '').toLowerCase().includes(q) ||
        (b.address || '').toLowerCase().includes(q) ||
        (b.reference_no || b.referenceNo || '').toLowerCase().includes(q) ||
        (statusMeta.label || '').toLowerCase().includes(q)
      );
    });
  }

  // 5. Sorting
  list.sort((a, b) => {
    const getAmt = (x) => {
      const pkg = findPackageByLabel(x.packageChosen || x.package);
      return pkg ? pkg.price : (Number(x.amountDue || x.amount_due) || 1299);
    };

    if (currentSortFilter === 'date_desc') {
      return (b.date || '').localeCompare(a.date || '');
    }
    if (currentSortFilter === 'amount_desc') {
      return getAmt(b) - getAmt(a);
    }
    if (currentSortFilter === 'amount_asc') {
      return getAmt(a) - getAmt(b);
    }
    if (currentSortFilter === 'newest') {
      return (b.created_at || b.id || '').localeCompare(a.created_at || a.id || '');
    }
    return (a.date || '').localeCompare(b.date || '');
  });

  // Update Result Count & Reset Button
  const countEl = document.getElementById('ledger-result-count');
  const resetBtn = document.getElementById('btn-reset-filters');
  const isFiltered = currentLedgerFilter !== 'all' || currentPackageFilter !== 'all' || currentDateFilter !== 'all' || currentSearchQuery !== '' || currentSortFilter !== 'newest';

  if (countEl) {
    countEl.textContent = list.length + ' of ' + cachedBookings.length + ' reservations';
  }
  if (resetBtn) {
    resetBtn.style.display = isFiltered ? 'inline-flex' : 'none';
  }

  if (list.length === 0) {
    container.innerHTML = '<div class="admin-ledger-empty"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg><p>No reservations match your filters.</p></div>';
    return;
  }

  const todayStr = new Date().toLocaleDateString('en-CA');
  const oneDayAgoMs = Date.now() - 24 * 60 * 60 * 1000;

  const cardsHtml = list
    .map((b) => {
      const st = BOOKING_STATUSES[b.normStatus] || BOOKING_STATUSES.pending_deposit;
      const isCancelled = b.normStatus === 'cancelled';
      const isCompleted = b.normStatus === 'completed';
      const isUpcomingOrToday = !b.date || b.date >= todayStr;
      const isNewBooking = isUpcomingOrToday && !isCancelled && !isCompleted && b.created_at && new Date(b.created_at).getTime() >= oneDayAgoMs;
      const isHoldExpired = isUpcomingOrToday && b.normStatus === 'pending_deposit' && b.created_at && (Date.now() - new Date(b.created_at).getTime() > 60 * 60 * 1000);
      const pkg = findPackageByLabel(b.packageChosen || b.package);
      const pkgLabel = pkg ? `${pkg.tier} (${pkg.durationTag})` : (b.packageChosen || b.package || 'Full Karaoke');
      const totalRateNum = pkg ? pkg.price : (Number(b.amountDue || b.amount_due) || 1299);
      const depositNum = Number(b.amountDue || b.amount_due) || (pkg ? pkg.deposit : 500) || 500;
      const balanceNum = Math.max(0, totalRateNum - depositNum);
      const pkgRate = `<span class="peso-inline">${pesoIconSvg(13)}${totalRateNum.toLocaleString()}</span>`;
      const depositRate = `<span class="peso-inline">${pesoIconSvg(12)}${depositNum.toLocaleString()}</span>`;
      const balanceRate = `<span class="peso-inline">${pesoIconSvg(12)}${balanceNum.toLocaleString()}</span>`;
      const safeMapUrl = sanitizeHttpUrl(b.map_link || b.mapLink || b.map_url || b.mapUrl, '');
      const safeProofUrl = sanitizeHttpUrl(b.proof_url || b.proofUrl, '');
      const fbName = b.fb_name || b.fbName;
      const deliveryTime = b.delivery_time || b.deliveryTime || '';
      const refNo = b.reference_no || b.referenceNo || '';
      const payChannel = b.payment_channel || b.paymentChannel || 'GCash';
      const submittedAt = b.created_at
        ? new Date(b.created_at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
        : '';

      const safeId = escapeHtml(b.id || '');
      const safeDate = escapeHtml(b.date || '');
      const safeTelHref = encodeURIComponent(String(b.phone || '').replace(/[^+\d]/g, ''));

      // Contextual advance button
      let advanceButtonHtml = '';
      if (st.nextAction && st.nextStatus) {
        advanceButtonHtml = `
          <button type="button" class="btn-admin-advance btn-step-${escapeHtml(st.nextStatus)}" data-action="status" data-booking-id="${safeId}" data-next-status="${escapeHtml(st.nextStatus)}" data-booking-date="${safeDate}">
            ${st.nextIcon || ''}
            <span>${st.nextActionHtml || escapeHtml(st.nextAction)}</span>
          </button>
        `;
      }

      // Status selector options
      const statusOptionsHtml = Object.values(BOOKING_STATUSES)
        .map((opt) => `<option value="${escapeHtml(opt.key)}" ${opt.key === b.normStatus ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`)
        .join('');

      const formattedEventDate = b.date
        ? new Date(b.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
        : 'TBD';

      return `
        <div class="ledger-row-card ${isCancelled ? 'booking-cancelled' : ''} ${isCompleted ? 'booking-completed' : ''}" data-booking-id="${safeId}" title="Booking #${safeId}${submittedAt ? ` • Submitted ${escapeHtml(submittedAt)}` : ''}">
          <div class="ledger-col-main">
            <div class="ledger-row-head">
              <span class="ledger-customer-name">${escapeHtml(b.name || 'Customer')}</span>
              ${isNewBooking ? '<span class="admin-badge-new-booking">NEW</span>' : ''}
            </div>
            <div class="ledger-meta-line">
              <span>${escapeHtml(formattedEventDate)}${deliveryTime ? ` • ${escapeHtml(deliveryTime)}` : ''}</span>
            </div>
            <div class="ledger-contact-line">
              ${b.phone ? `<a href="tel:${safeTelHref}" class="ledger-link">${escapeHtml(b.phone)}</a>` : ''}
              ${fbName ? `<span class="ledger-dot">&middot;</span><a href="https://m.me/KSoundRentals" target="_blank" rel="noopener noreferrer" class="ledger-link">${escapeHtml(fbName)}</a>` : ''}
            </div>
          </div>

          <div class="ledger-col-pkg">
            <div class="ledger-pkg-name">${escapeHtml(pkgLabel)} <span class="ledger-muted">&middot;</span> ${pkgRate}</div>
            <div class="ledger-price-line">
              <span class="ledger-muted">Bal on delivery: ${balanceRate}</span>
            </div>
            <div class="ledger-venue-line">
              <span class="ledger-venue-text">${escapeHtml(b.address || 'Lapu-Lapu City')}</span>
              ${safeMapUrl ? `<a href="${escapeHtml(safeMapUrl)}" target="_blank" rel="noopener noreferrer" class="ledger-map-link">Map ↗</a>` : ''}
            </div>
          </div>

          <div class="ledger-col-proof">
            <span class="admin-status-badge ${escapeHtml(st.badgeClass)}">
              <span class="status-indicator"></span>
              <span>${escapeHtml(st.label)}</span>
            </span>
            <div class="ledger-proof-row">
              ${refNo ? `<span class="ledger-ref-pill">Ref: ${escapeHtml(refNo)}</span>` : ''}
              ${
                safeProofUrl
                  ? `<button type="button" class="ledger-proof-chip" data-action="view-proof" data-proof-url="${escapeHtml(safeProofUrl)}" data-booking-id="${safeId}" data-booking-date="${safeDate}" data-booking-status="${escapeHtml(b.normStatus)}" data-ref-no="${escapeHtml(refNo)}" data-customer-name="${escapeHtml(b.name || 'Customer')}" title="Inspect GCash screenshot">
                       <img src="${escapeHtml(safeProofUrl)}" alt="Proof #${safeId}" loading="lazy">
                       <span>Proof ↗</span>
                     </button>`
                  : ''
              }
            </div>
          </div>

          <div class="ledger-col-actions">
            ${advanceButtonHtml}
            <div class="ledger-secondary-actions">
              <select class="admin-status-select" data-action="status-select" data-booking-id="${safeId}" data-booking-date="${safeDate}" title="Change status" aria-label="Booking status">
                ${statusOptionsHtml}
              </select>
              <button type="button" class="ledger-icon-delete" data-action="delete" data-booking-id="${safeId}" data-booking-date="${safeDate}" title="Delete booking" aria-label="Delete booking">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
              </button>
            </div>
          </div>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `<div class="admin-ledger-scroll">${cardsHtml}</div>`;

  if (!container.dataset.ledgerDelegated) {
    container.dataset.ledgerDelegated = '1';
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const id = btn.dataset.bookingId;
      const dateStr = btn.dataset.bookingDate;
      if (action === 'status') {
        updateBookingStatus(id, btn.dataset.nextStatus, dateStr);
      } else if (action === 'delete') {
        deleteSavedBooking(id, dateStr);
      } else if (action === 'view-proof') {
        openProofLightbox({
          url: btn.dataset.proofUrl,
          id,
          dateStr,
          status: btn.dataset.bookingStatus,
          refNo: btn.dataset.refNo,
          customerName: btn.dataset.customerName
        });
      }
    });
    container.addEventListener('change', (e) => {
      const sel = e.target.closest('select[data-action="status-select"]');
      if (!sel) return;
      updateBookingStatus(sel.dataset.bookingId, sel.value, sel.dataset.bookingDate);
    });
  }
}

let activeProofContext = null;

function openProofLightbox({ url, id, dateStr, status, refNo, customerName }) {
  const modal = document.getElementById('proof-lightbox-modal');
  const img = document.getElementById('proof-lightbox-img');
  const titleEl = document.getElementById('proof-lightbox-title');
  const metaEl = document.getElementById('proof-lightbox-meta');
  const origLink = document.getElementById('proof-lightbox-original');
  const verifyBtn = document.getElementById('proof-lightbox-verify-btn');
  if (!modal || !img || !url) return;

  activeProofContext = { id, dateStr };
  img.src = url;
  if (origLink) origLink.href = url;
  if (titleEl) titleEl.textContent = `${customerName || 'Customer'} • #${id || ''}`;
  if (metaEl) metaEl.textContent = [dateStr, refNo ? `Ref: ${refNo}` : ''].filter(Boolean).join(' • ');
  if (verifyBtn) {
    verifyBtn.style.display = status === 'pending_deposit' ? 'inline-flex' : 'none';
  }
  modal.style.display = 'flex';
}

function initProofLightboxModal() {
  const modal = document.getElementById('proof-lightbox-modal');
  const backdrop = document.getElementById('proof-lightbox-backdrop');
  const closeBtn = document.getElementById('proof-lightbox-close');
  const verifyBtn = document.getElementById('proof-lightbox-verify-btn');
  if (!modal) return;

  const close = () => {
    modal.style.display = 'none';
    activeProofContext = null;
  };
  backdrop?.addEventListener('click', close);
  closeBtn?.addEventListener('click', close);
  verifyBtn?.addEventListener('click', async () => {
    if (!activeProofContext) return;
    const { id, dateStr } = activeProofContext;
    close();
    await updateBookingStatus(id, 'deposit_verified', dateStr);
  });
}

export async function updateBookingStatus(id, newStatus, dateStr) {
  try {
    const target = cachedBookings.find((b) => b.id === id);
    const theDate = dateStr || (target ? target.date : null);

    await updateBookingStatusInDB(id, newStatus, theDate);
    if (target) {
      target.status = newStatus;
    }

    if (theDate) {
      if (newStatus === 'cancelled') {
        const hasOtherActive = cachedBookings.some(
          (b) => b.id !== id && b.date === theDate && b.status !== 'cancelled'
        );
        if (!hasOtherActive) {
          const idx = blockedDates.indexOf(theDate);
          if (idx !== -1) {
            blockedDates.splice(idx, 1);
          }
        }
      } else {
        if (!blockedDates.includes(theDate)) {
          blockedDates.push(theDate);
        }
      }
      renderCalendar(currentYear, currentMonth);
    }

    updateAdminAnalytics(cachedBookings);
    renderFilteredBookingsList();
  } catch (err) {
    alert('Failed to update status: ' + (err.message || 'Error'));
  }
}

export async function renderAdminLedger() {
  const container = document.getElementById('admin-bookings-list');
  if (!container) return;

  if (!isAdmin) {
    container.style.display = 'none';
    return;
  }

  container.style.display = 'block';

  if (!isSupabaseConfigured()) {
    container.innerHTML = `
      <div class="admin-supabase-notice">
        <div class="supabase-badge">⚡ Supabase Database</div>
        <h4>Database Connection Needed</h4>
        <p>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> in your <code>.env</code> file.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = '<div style="padding:28px; text-align:center; color:var(--text-muted); font-size:13.5px;">Syncing live reservations from Supabase...</div>';

  cachedBookings = await getSavedBookings();
  updateAdminAnalytics(cachedBookings);
  renderFilteredBookingsList();
}

export function unlockAdmin(forceState) {
  isAdmin = typeof forceState === 'boolean' ? forceState : !isAdmin;
  renderCalendar(currentYear, currentMonth);
  renderAdminLedger();
}

export { adminSignIn, adminSignOut, getAdminSession };


export function toggleMobileSidebar(open) {
  const sidebar = document.getElementById('dash-sidebar');
  const backdrop = document.getElementById('dash-sidebar-backdrop');
  if (!sidebar) return;

  const isOpen = typeof open === 'boolean' ? open : !sidebar.classList.contains('open');
  sidebar.classList.toggle('open', isOpen);
  if (backdrop) {
    backdrop.classList.toggle('open', isOpen);
  }
}

export function switchAdminPage(pageId) {
  const pages = ['view-overview', 'view-calendar', 'view-ledger'];
  const titles = {
    'view-overview': 'Overview',
    'view-calendar': 'Calendar',
    'view-ledger': 'Reservations'
  };

  const targetId = (pageId === 'view-analytics' || !pages.includes(pageId)) ? 'view-overview' : pageId;

  pages.forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.style.display = id === targetId ? 'block' : 'none';
    }
  });

  document.querySelectorAll('.dash-side-link, .dash-bottom-nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === targetId);
  });

  const titleEl = document.getElementById('dash-active-page-title');
  if (titleEl && titles[targetId]) {
    titleEl.textContent = titles[targetId];
  }

  try {
    const hash = '#' + targetId.replace('view-', '');
    if (window.location.hash !== hash) {
      window.history.replaceState(null, '', hash);
    }
  } catch (e) {}

  toggleMobileSidebar(false);

  if (targetId === 'view-overview') {
    requestAnimationFrame(() => {
      if (revenueChartInstance) revenueChartInstance.resize();
      if (statusChartInstance) statusChartInstance.resize();
    });
  }
}


export async function purgeStaleHolds() {
  const oneHourAgo = Date.now() - 60 * 60 * 1000;
  const stale = cachedBookings.filter(
    (b) => b.normStatus === 'pending_deposit' && b.created_at && new Date(b.created_at).getTime() < oneHourAgo
  );

  if (stale.length === 0) {
    alert('No stale unverified holds found. All pending reservations are within the active 1-hour window.');
    return;
  }

  if (!confirm(`Found ${stale.length} unverified pending hold(s) older than 1 hour.\nCancel them and reopen their calendar dates?`)) {
    return;
  }

  try {
    for (const b of stale) {
      await updateBookingStatus(b.id, 'cancelled', b.date);
    }
    alert(`Successfully released ${stale.length} stale hold(s). Calendar dates are now open for new bookings.`);
  } catch (err) {
    alert('Error releasing stale holds: ' + (err.message || 'Error'));
  }
}

export async function purgeOldRecords() {
  const todayStr = new Date().toLocaleDateString('en-CA');
  const oldRecords = cachedBookings.filter(
    (b) => (b.date && b.date < todayStr) || normalizeBookingStatus(b.status) === 'cancelled'
  );

  if (oldRecords.length === 0) {
    alert('No past or cancelled records to delete.');
    return;
  }

  if (!confirm(`Permanently delete ${oldRecords.length} past and/or cancelled record(s)?\nThis cannot be undone.`)) {
    return;
  }

  try {
    for (const b of oldRecords) {
      await deleteBookingFromDB(b.id, b.date);
    }
    await renderAdminLedger();
    await syncBlockedDatesFromServer();
    alert(`Deleted ${oldRecords.length} old/cancelled record(s).`);
  } catch (err) {
    alert('Error deleting old records: ' + (err.message || 'Error'));
  }
}

export function initCalendar() {
  const root = document.getElementById('calendar-root');
  if (!root) return;

  const now = new Date();
  renderCalendar(now.getFullYear(), now.getMonth());
  syncBlockedDatesFromServer();
  initProofLightboxModal();

  let realtimeTimer = null;
  subscribeToBookingChanges(() => {
    clearTimeout(realtimeTimer);
    realtimeTimer = setTimeout(() => {
      syncBlockedDatesFromServer();
      if (isAdmin) {
        renderAdminLedger();
      }
    }, 400);
  });

  const dateInput = document.getElementById('input-date');
  if (dateInput) {
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    dateInput.min = todayStr;

    dateInput.addEventListener('change', () => {
      if (dateInput.value && !isBlocked(dateInput.value)) {
        selectedDate = dateInput.value;
        const parts = dateInput.value.split('-').map(Number);
        if (parts.length === 3) {
          renderCalendar(parts[0], parts[1] - 1);
        }
      }
    });
  }

  window.renderCalendar = renderCalendar;
  window.selectDate = selectDate;
  window.useSelectedDate = useSelectedDate;
  window.toggleBlock = toggleBlock;
  window.unlockAdmin = unlockAdmin;
  window.deleteSavedBooking = deleteSavedBooking;
  window.cancelSavedBooking = cancelSavedBooking;
  window.reactivateSavedBooking = reactivateSavedBooking;
  window.clearAllSavedBookings = clearAllSavedBookings;
  window.exportBookingsCsv = exportBookingsCsv;
  window.renderAdminLedger = renderAdminLedger;
  window.setLedgerFilter = setLedgerFilter;
  window.filterAdminLedger = filterAdminLedger;
  window.updateBookingStatus = updateBookingStatus;
  window.switchAdminPage = switchAdminPage;
  window.toggleMobileSidebar = toggleMobileSidebar;
  window.setPackageFilter = setPackageFilter;
  window.setDateFilter = setDateFilter;
  window.setSortFilter = setSortFilter;
  window.resetAllFilters = resetAllFilters;
  window.filterAdminLedgerSearch = filterAdminLedgerSearch;
  window.purgeStaleHolds = purgeStaleHolds;
  window.purgeOldRecords = purgeOldRecords;
}
