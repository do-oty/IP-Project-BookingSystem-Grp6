// ===================================================
// K-SOUNDRENTALS — Strict Supabase Database Engine
// ===================================================

import { createClient } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './packages.js';

let supabaseClient = null;

export function getSupabase() {
  if (supabaseClient) return supabaseClient;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_URL === 'YOUR_SUPABASE_URL') {
    return null;
  }
  supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  return supabaseClient;
}

export function isSupabaseConfigured() {
  const url = SUPABASE_URL?.trim() || '';
  const key = SUPABASE_ANON_KEY?.trim() || '';
  return Boolean(url && key && url.startsWith('http') && key.length > 10);
}

// 1. Fetch live bookings strictly from Supabase
export async function getBookingsFromDB() {
  const supabase = getSupabase();
  if (!supabase) {
    console.warn('[K-SoundRentals] Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your .env or Vercel.');
    return [];
  }

  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[K-SoundRentals] Error reading bookings from Supabase:', error.message);
    return [];
  }

  return data || [];
}

// 1.5 Upload GCash payment proof screenshot to Supabase Storage
export async function uploadPaymentProof(file, bookingId) {
  const supabase = getSupabase();
  if (!supabase || !file) return null;

  const rawExt = (file.name || '').split('.').pop()?.toLowerCase() || 'jpg';
  const ext = ['jpg', 'jpeg', 'png', 'webp'].includes(rawExt) ? rawExt : 'jpg';
  const safeId = String(bookingId || 'KS').replace(/[^A-Za-z0-9_-]/g, '');
  const path = `${safeId}-${Date.now()}.${ext}`;

  const { error: uploadError } = await supabase.storage
    .from('payment-proofs')
    .upload(path, file, {
      cacheControl: '3600',
      upsert: false,
      contentType: file.type || 'image/jpeg'
    });

  if (uploadError) {
    console.warn('[K-SoundRentals] Could not upload payment proof to Storage:', uploadError.message);
    return null;
  }

  const { data } = supabase.storage.from('payment-proofs').getPublicUrl(path);
  return data?.publicUrl || null;
}

// 2. Insert booking atomically into Supabase (with fallback if RPC is not yet deployed)
export async function saveBookingToDB(bookingData) {
  const supabase = getSupabase();
  const bookingId = bookingData.id || ('KS-' + Math.random().toString(36).substring(2, 8).toUpperCase());

  const payload = {
    id: bookingId,
    name: bookingData.name,
    phone: bookingData.phone,
    date: bookingData.date,
    delivery_time: bookingData.deliveryTime,
    package: bookingData.packageChosen,
    address: bookingData.address,
    map_link: bookingData.mapLink || null,
    payment_channel: bookingData.paymentChannel,
    payment_type: bookingData.paymentTypeLabel,
    amount_due: bookingData.amountDue,
    reference_no: bookingData.referenceNo || null,
    proof_url: bookingData.proofUrl || null,
    status: 'pending_deposit'
  };

  if (bookingData.fbName) {
    payload.fb_name = bookingData.fbName;
  }

  if (!supabase) {
    console.warn('[K-SoundRentals] Supabase credentials missing. Booking was not saved to database.');
    return payload;
  }

  const rpcRes = await supabase.rpc('create_booking', {
    p_id: bookingId,
    p_name: payload.name,
    p_phone: payload.phone,
    p_fb_name: bookingData.fbName || '',
    p_date: payload.date,
    p_delivery_time: payload.delivery_time,
    p_package: payload.package,
    p_address: payload.address,
    p_map_link: payload.map_link || '',
    p_payment_channel: payload.payment_channel || '',
    p_payment_type: payload.payment_type || '',
    p_amount_due: payload.amount_due ?? 500,
    p_reference_no: payload.reference_no || '',
    p_proof_url: payload.proof_url || ''
  });

  if (!rpcRes.error) {
    return rpcRes.data || payload;
  }

  const rpcMsg = rpcRes.error.message || '';
  if (rpcMsg.includes('DATE_ALREADY_BOOKED') || rpcRes.error.code === '23505') {
    const takenErr = new Error('DATE_ALREADY_BOOKED');
    takenErr.code = 'DATE_ALREADY_BOOKED';
    throw takenErr;
  }

  // Fallback to direct table insert only when the RPC function is not deployed yet
  const rpcMissing = rpcRes.error.code === 'PGRST202' || rpcMsg.includes('create_booking');
  if (!rpcMissing) {
    console.error('[K-SoundRentals] Error creating booking via RPC:', rpcMsg);
    throw rpcRes.error;
  }

  let { error } = await supabase
    .from('bookings')
    .insert([payload]);

  if (error && error.message && (error.message.includes('fb_name') || error.message.includes('proof_url'))) {
    if (error.message.includes('fb_name')) delete payload.fb_name;
    if (error.message.includes('proof_url')) delete payload.proof_url;
    const retry = await supabase
      .from('bookings')
      .insert([payload]);
    error = retry.error;
  }

  if (error) {
    if (error.code === '23505') {
      const takenErr = new Error('DATE_ALREADY_BOOKED');
      takenErr.code = 'DATE_ALREADY_BOOKED';
      throw takenErr;
    }
    console.error('[K-SoundRentals] Error writing booking to Supabase:', error.message);
    throw error;
  }

  // Lock the event date in Supabase blocked_dates
  if (bookingData.date) {
    await syncBlockedDateToDB(bookingData.date, true);
  }

  return payload;
}

// 2.5 Update booking operational status in Supabase
export async function updateBookingStatusInDB(id, newStatus, dateStr) {
  const supabase = getSupabase();
  if (!supabase) return;

  const { error } = await supabase
    .from('bookings')
    .update({ status: newStatus })
    .eq('id', id);

  if (error) {
    console.error('[K-SoundRentals] Error updating booking status in Supabase:', error.message);
    throw error;
  }

  // If status is cancelled, check if any other active reservation exists on dateStr
  if (dateStr) {
    if (newStatus === 'cancelled') {
      const { data: remainingActive } = await supabase
        .from('bookings')
        .select('id')
        .eq('date', dateStr)
        .neq('status', 'cancelled')
        .neq('id', id);

      if (!remainingActive || remainingActive.length === 0) {
        await syncBlockedDateToDB(dateStr, false);
      }
    } else {
      await syncBlockedDateToDB(dateStr, true);
    }
  }
}

// 3. Cancel booking strictly in Supabase (and reopen calendar date)
export async function cancelBookingInDB(id, dateStr) {
  await updateBookingStatusInDB(id, 'cancelled', dateStr);
}

// 4. Reactivate booking strictly in Supabase (and relock calendar date)
export async function reactivateBookingInDB(id, dateStr) {
  await updateBookingStatusInDB(id, 'deposit_verified', dateStr);
}

// 5. Delete booking record permanently from Supabase (and remove its Storage proof image)
export async function deleteBookingFromDB(id, dateStr) {
  const supabase = getSupabase();
  if (!supabase) return;

  // Fetch proof_url before deleting so we can clean up Supabase Storage
  try {
    const { data: row } = await supabase
      .from('bookings')
      .select('proof_url')
      .eq('id', id)
      .maybeSingle();

    if (row?.proof_url && row.proof_url.includes('/payment-proofs/')) {
      const storagePath = decodeURIComponent(row.proof_url.split('/payment-proofs/')[1].split('?')[0]);
      if (storagePath) {
        await supabase.storage.from('payment-proofs').remove([storagePath]).catch(() => {});
      }
    }
  } catch {
    // Non-fatal storage cleanup error
  }

  const { error } = await supabase
    .from('bookings')
    .delete()
    .eq('id', id);

  if (error) {
    console.error('[K-SoundRentals] Error deleting booking from Supabase:', error.message);
    throw error;
  }

  if (dateStr) {
    const { data: remainingActive } = await supabase
      .from('bookings')
      .select('id')
      .eq('date', dateStr)
      .neq('status', 'cancelled');

    if (!remainingActive || remainingActive.length === 0) {
      await syncBlockedDateToDB(dateStr, false);
    }
  }
}

// 5.5 Public Booking Status Lookup (Booking ID + last 4 digits of mobile number)
export async function lookupBookingStatus(bookingId, phoneLast4) {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Database connection unavailable.');

  const { data, error } = await supabase.rpc('lookup_booking_status', {
    p_booking_id: String(bookingId || '').trim().toUpperCase(),
    p_phone_last4: String(phoneLast4 || '').replace(/\D/g, '').slice(-4)
  });

  if (error) {
    throw error;
  }

  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

// 5.6 Realtime subscription for bookings & blocked_dates
export function subscribeToBookingChanges(onChange) {
  const supabase = getSupabase();
  if (!supabase || typeof onChange !== 'function') return null;

  const channel = supabase
    .channel('ksound-live-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => onChange('bookings'))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'blocked_dates' }, () => onChange('blocked_dates'))
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

// 6. Fetch live blocked dates strictly from Supabase
export async function getBlockedDatesFromDB() {
  const supabase = getSupabase();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('blocked_dates')
    .select('date');

  if (error) {
    console.error('[K-SoundRentals] Error fetching blocked dates from Supabase:', error.message);
    return [];
  }

  return (data || []).map((row) => row.date);
}

// 7. Upsert or delete blocked date strictly in Supabase
export async function syncBlockedDateToDB(dateStr, shouldBlock) {
  const supabase = getSupabase();
  if (!supabase || !dateStr) return;

  if (shouldBlock) {
    const { error } = await supabase
      .from('blocked_dates')
      .upsert({ date: dateStr }, { onConflict: 'date' });
    if (error) {
      console.error('[K-SoundRentals] Error blocking date in Supabase:', error.message);
    }
  } else {
    const { error } = await supabase
      .from('blocked_dates')
      .delete()
      .eq('date', dateStr);
    if (error) {
      console.error('[K-SoundRentals] Error unblocking date in Supabase:', error.message);
    }
  }
}

// 8. Official Supabase Auth Methods
export async function adminSignIn(email, password) {
  const supabase = getSupabase();
  if (!supabase) throw new Error('Supabase is not configured.');
  return await supabase.auth.signInWithPassword({ email, password });
}

export async function adminSignOut() {
  const supabase = getSupabase();
  if (!supabase) return;
  return await supabase.auth.signOut();
}

export async function getAdminSession() {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data?.session || null;
}

export function onAdminAuthChange(callback) {
  const supabase = getSupabase();
  if (!supabase) return { data: { subscription: { unsubscribe: () => {} } } };
  return supabase.auth.onAuthStateChange(callback);
}
