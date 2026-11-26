// ===================================================
// K-SOUNDRENTALS — Admin CSV Export Helper
// ===================================================

/** Export all bookings fetched by `fetchBookings` to a downloadable CSV file. */
export async function exportBookingsCsv(fetchBookings) {
  const bookings = await fetchBookings();
  if (!bookings || bookings.length === 0) {
    alert('No bookings to export.');
    return;
  }

  const headers = ['ID', 'Status', 'Date', 'Time', 'Customer', 'Phone', 'Package', 'Amount', 'Payment', 'RefNo', 'ProofUrl', 'Address', 'MapLink', 'Created'];
  const rows = bookings.map((b) => [
    b.id || '',
    b.status || 'confirmed',
    b.date || '',
    b.deliveryTime || b.delivery_time || '',
    `"${(b.name || '').replace(/"/g, '""')}"`,
    b.phone || '',
    `"${(b.packageChosen || b.package || '').replace(/"/g, '""')}"`,
    b.amountDue || b.amount_due || '',
    `"${(b.paymentChannel || b.payment_channel || '')} - ${(b.paymentTypeLabel || b.payment_type || '')}"`,
    b.referenceNo || b.reference_no || '',
    b.proofUrl || b.proof_url || '',
    `"${(b.address || '').replace(/"/g, '""')}"`,
    b.mapLink || b.map_link || '',
    b.createdAt || b.created_at || ''
  ]);

  const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement('a');
  link.setAttribute('href', encodedUri);
  link.setAttribute('download', `ksound-bookings-${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
