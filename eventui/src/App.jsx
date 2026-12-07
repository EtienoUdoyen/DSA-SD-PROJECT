import { useEffect, useState } from 'react';
import * as api from './api.js';
import { renderQrDataUrl } from '../../public/js/qr.js';
import { clearSession, getSession, saveSession } from './session.js';
import './App.css';

const DAY_MS = 24 * 60 * 60 * 1000;

function previewRefundCents(booking, event) {
  if (!booking || booking.status !== 'paid') return 0;
  if (!event?.startsAt) return booking.amountCents;
  const msBeforeStart = new Date(event.startsAt).getTime() - Date.now();
  if (msBeforeStart <= 0) return 0;
  if (msBeforeStart >= 7 * DAY_MS) return booking.amountCents;
  if (msBeforeStart >= 2 * DAY_MS) return Math.floor(booking.amountCents * 0.5);
  return 0;
}

function formatCountdown(msRemaining) {
  const totalSeconds = Math.max(0, Math.ceil(msRemaining / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

function Header({ user, onSignOut }) {
  return (
    <header className="site-header">
      <a className="brand" href="/">Event Ticketing</a>
      <nav aria-label="Main navigation">
        <a href="/">Events</a>
        {user?.role === 'attendee' && <a href="/tickets.html">My tickets</a>}
        {user?.role === 'organizer' && <a href="/organizer.html">Organizer</a>}
        {user?.role === 'staff' && <a href="/checkin.html">Check-in</a>}
        {user ? (
          <button type="button" className="nav-button" onClick={onSignOut}>Sign out</button>
        ) : (
          <a href="/login.html">Log in</a>
        )}
      </nav>
    </header>
  );
}

function PageMessage({ error, status }) {
  return (
    <>
      {status && <p className="status" role="status">{status}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </>
  );
}

function EventList() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ q: '', city: '', maxPrice: '', sort: 'date' });

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const criteria = {
      q: filters.q,
      city: filters.city,
      sort: filters.sort,
      maxPriceCents: filters.maxPrice === '' ? undefined : Math.round(Number(filters.maxPrice) * 100),
    };
    api.listEvents(criteria)
      .then(({ events: results }) => {
        if (active) setEvents(results);
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [filters]);

  function update(event) {
    setFilters((current) => ({ ...current, [event.target.name]: event.target.value }));
  }

  const cities = [...new Set(events.map((event) => event.city))].sort();
  return (
    <main>
      <h1>Find an event</h1>
      <form className="filters" onSubmit={(event) => event.preventDefault()}>
        <label>Search events
          <input name="q" type="search" value={filters.q} onChange={update} placeholder="Title or venue" />
        </label>
        <label>City
          <select name="city" value={filters.city} onChange={update}>
            <option value="">All cities</option>
            {cities.map((city) => <option key={city} value={city}>{city}</option>)}
          </select>
        </label>
        <label>Maximum price (₦)
          <input name="maxPrice" type="number" min="0" step="100" value={filters.maxPrice} onChange={update} />
        </label>
        <label>Sort by
          <select name="sort" value={filters.sort} onChange={update}>
            <option value="date">Date</option>
            <option value="price">Price</option>
            <option value="availability">Availability</option>
          </select>
        </label>
      </form>
      <PageMessage status={loading ? 'Loading events…' : `${events.length} event(s) found`} error={error} />
      {!loading && !error && (
        <ul className="event-list">
          {events.map((event) => (
            <li className="card" key={event.id}>
              <h2><a href={`/event.html?id=${encodeURIComponent(event.id)}`}>{event.title}</a></h2>
              <p>{event.city} · {event.venue}</p>
              <p>{new Date(event.startsAt).toLocaleString()}</p>
              <p className="price">{event.minPriceCents === null ? 'No tickets yet' : `From ${money(event.minPriceCents)}`}</p>
              <p>{event.seatsLeft ? `${event.seatsLeft} seats left` : 'Sold out'}</p>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}

function EventPage({ user }) {
  const eventId = new URLSearchParams(location.search).get('id');
  const [event, setEvent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [booking, setBooking] = useState(null);
  const [paymentToken, setPaymentToken] = useState('tok_success');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!eventId) {
      setError('No event was selected.');
      setLoading(false);
      return;
    }
    api.getEvent(eventId)
      .then(setEvent)
      .catch((cause) => setError(cause.message))
      .finally(() => setLoading(false));
  }, [eventId]);

  async function book(tierId) {
    if (user?.role !== 'attendee') {
      setError(user ? 'Only attendees can book tickets.' : 'Log in as an attendee to book tickets.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setBooking(await api.createBooking({ tierId, quantity: Number(quantity) }));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function joinWaitlist(tierId) {
    if (user?.role !== 'attendee') {
      setError(user ? 'Only attendees can join the waitlist.' : 'Log in as an attendee to join the waitlist.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.joinWaitlist({ tierId, quantity: Number(quantity) });
      setNotice('You have been added to the waitlist. Check My tickets for offers.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    setBusy(true);
    setError('');
    try {
      setBooking(await api.pay(booking.reference, paymentToken));
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <main><PageMessage status="Loading event…" /></main>;
  if (error && !event) return <main><PageMessage error={error} /><a href="/">Back to events</a></main>;
  return (
    <main>
      <a href="/">← All events</a>
      <h1>{event.title}</h1>
      <p>{event.city} · {event.venue}</p>
      <p>{new Date(event.startsAt).toLocaleString()}</p>
      <PageMessage error={error} status={notice} />
      {booking ? (
        <section className="card">
          <h2>{booking.status === 'paid' ? 'Ticket confirmed' : 'Checkout'}</h2>
          <p>Booking reference: {booking.reference}</p>
          <p>Total: {money(booking.amountCents)}</p>
          {booking.status === 'paid' && (
            <p><a href="/tickets.html">View QR code in My tickets →</a></p>
          )}
          {booking.status === 'pending' && (
            <form onSubmit={(formEvent) => { formEvent.preventDefault(); pay(); }}>
              <label>Payment method
                <select value={paymentToken} onChange={(e) => setPaymentToken(e.target.value)}>
                  <option value="tok_success">Test card that works</option>
                  <option value="tok_declined">Test card that is declined</option>
                </select>
              </label>
              <button className="primary" disabled={busy}>Pay</button>
            </form>
          )}
        </section>
      ) : (
        <section>
          <h2>Tickets</h2>
          <label>Quantity
            <input type="number" min="1" max="10" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </label>
          <ul className="tier-list">
            {event.tiers.map((tier) => (
              <li className="card" key={tier.id}>
                <h3>{tier.name}</h3>
                <p>{money(tier.priceCents)} · {tier.seatsLeft} left</p>
                {tier.seatsLeft < 1 ? (
                  <button type="button" disabled={busy} onClick={() => joinWaitlist(tier.id)}>
                    Join waitlist
                  </button>
                ) : (
                  <button type="button" className="primary" disabled={busy} onClick={() => book(tier.id)}>
                    Book tickets
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

function AuthPage({ onAuthenticated }) {
  const [signup, setSignup] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setLoading(true);
    setError('');
    try {
      const result = signup ? await api.signup(values) : await api.login(values);
      onAuthenticated(result);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="narrow">
      <h1>{signup ? 'Create your account' : 'Log in'}</h1>
      <PageMessage error={error} />
      <form className="stack" onSubmit={submit}>
        {signup && <label>Name <input name="name" autoComplete="name" /></label>}
        <label>Email <input name="email" type="email" autoComplete="email" required /></label>
        <label>Password <input name="password" type="password" autoComplete={signup ? 'new-password' : 'current-password'} minLength="8" required /></label>
        {signup && (
          <label>Role
            <select name="role" defaultValue="attendee">
              <option value="attendee">Attendee</option>
              <option value="organizer">Organizer</option>
              <option value="staff">Staff</option>
            </select>
          </label>
        )}
        <button className="primary" disabled={loading}>{loading ? 'Please wait…' : signup ? 'Sign up' : 'Log in'}</button>
      </form>
      <p className="switch-auth">
        {signup ? 'Already registered?' : 'New here?'}{' '}
        <button type="button" onClick={() => { setSignup(!signup); setError(''); }}>
          {signup ? 'Log in' : 'Create an account'}
        </button>
      </p>
    </main>
  );
}

function TicketsPage() {
  const [bookings, setBookings] = useState([]);
  const [waitlistEntries, setWaitlistEntries] = useState([]);
  const [eventsById, setEventsById] = useState({});
  const [confirmingRef, setConfirmingRef] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function refresh() {
    setLoading(true);
    setError('');
    try {
      const [bookingsRes, waitlistRes, eventsRes] = await Promise.all([
        api.listBookings(),
        api.listWaitlist(),
        api.listEvents(),
      ]);
      setBookings(bookingsRes.bookings ?? []);
      setWaitlistEntries(waitlistRes.entries ?? []);
      const map = {};
      for (const ev of eventsRes.events ?? []) {
        map[ev.id] = ev;
      }
      setEventsById(map);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  async function confirmCancel(reference) {
    setError('');
    setNotice('');
    try {
      const updated = await api.cancel(reference);
      setConfirmingRef('');
      if (updated.status === 'refunded') {
        setNotice(`Booking ${reference} cancelled. Refund issued: ${money(updated.refundCents ?? 0)}.`);
      } else {
        setNotice(`Booking ${reference} cancelled.`);
      }
      await refresh();
    } catch (cause) {
      setError(cause.message);
    }
  }

  async function acceptOffer(entryId) {
    setError('');
    setNotice('');
    try {
      const { booking } = await api.acceptWaitlistOffer(entryId);
      setNotice(`Offer accepted! Pending booking ${booking.reference} created.`);
      await refresh();
    } catch (cause) {
      setError(cause.message);
    }
  }

  return (
    <main>
      <h1>My tickets</h1>
      <PageMessage
        status={notice || (loading ? 'Loading your bookings…' : bookings.length ? '' : 'You have no bookings yet.')}
        error={error}
      />
      {!loading && (
        <>
          <ul className="event-list">
            {bookings.map((booking) => {
              const event = eventsById[booking.eventId];
              const canCancel = booking.status === 'pending' || booking.status === 'paid';
              const refundPreview = previewRefundCents(booking, event);
              const isConfirming = confirmingRef === booking.reference;

              return (
                <li className="card" key={booking.reference}>
                  <h2>{booking.reference}</h2>
                  {event && <p>{event.title}</p>}
                  <p>{booking.quantity} ticket(s) · {money(booking.amountCents)}</p>
                  <p>Status: {booking.status}</p>
                  {booking.status === 'paid' && booking.ticketToken && (
                    <div className="stack">
                      <img
                        src={renderQrDataUrl(booking.ticketToken)}
                        alt={`QR code for booking ${booking.reference}`}
                        width="180"
                        height="180"
                      />
                      <label>Ticket QR code token
                        <input readOnly value={booking.ticketToken} aria-label={`Ticket token for ${booking.reference}`} />
                      </label>
                    </div>
                  )}
                  {booking.status === 'checked_in' && booking.checkedInAt && (
                    <p>Checked in at: {new Date(booking.checkedInAt).toLocaleString()}</p>
                  )}
                  {booking.status === 'refunded' && (
                    <p>Refunded: {money(booking.refundCents ?? 0)}</p>
                  )}
                  {canCancel && !isConfirming && (
                    <button type="button" onClick={() => setConfirmingRef(booking.reference)}>
                      Cancel booking
                    </button>
                  )}
                  {canCancel && isConfirming && (
                    <div className="stack">
                      <p>
                        {booking.status === 'paid'
                          ? `Refund amount if you cancel now: ${money(refundPreview)}.`
                          : 'Cancel this unpaid booking? Refund amount: ₦0.'}
                      </p>
                      <button type="button" className="primary" onClick={() => confirmCancel(booking.reference)}>
                        Confirm cancel
                      </button>
                      <button type="button" onClick={() => setConfirmingRef('')}>
                        Keep booking
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          {waitlistEntries.length > 0 && (
            <section>
              <h2>My waitlist</h2>
              <ul className="event-list">
                {waitlistEntries.map((entry) => {
                  const event = eventsById[entry.eventId];
                  const msLeft = entry.offerExpiresAt
                    ? new Date(entry.offerExpiresAt).getTime() - nowMs
                    : 0;
                  const offerActive = entry.status === 'offered' && msLeft > 0;

                  return (
                    <li className="card" key={entry.id}>
                      <h3>{event ? event.title : entry.tierId}</h3>
                      <p>{entry.quantity} ticket(s) · Status: {entry.status}</p>
                      {offerActive && (
                        <>
                          <p role="timer">Offer expires in {formatCountdown(msLeft)}</p>
                          <button type="button" className="primary" onClick={() => acceptOffer(entry.id)}>
                            Accept
                          </button>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}

function CheckinPage() {
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    api.listEvents()
      .then(({ events: list }) => setEvents(list ?? []))
      .catch(() => {});
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const payload = { token: token.trim() };
      if (eventId) payload.eventId = eventId;
      const admitted = await api.checkIn(payload);
      setResult(admitted);
      setToken('');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="narrow">
      <h1>Staff ticket check-in</h1>
      <PageMessage
        error={error}
        status={result ? `Admitted ${result.reference} (${result.quantity} ticket(s)) at ${new Date(result.checkedInAt).toLocaleString()}` : ''}
      />
      <form className="stack" onSubmit={submit}>
        <label>Event (optional door filter)
          <select value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">Any published event</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>{ev.title} ({ev.city})</option>
            ))}
          </select>
        </label>
        <label>Ticket QR code token
          <input
            name="token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Paste scanned QR token"
            required
          />
        </label>
        <button className="primary" disabled={busy}>
          {busy ? 'Verifying…' : 'Scan & check in'}
        </button>
      </form>
    </main>
  );
}

function OrganizerPage() {
  const [event, setEvent] = useState(null);
  const [tiers, setTiers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function create(eventSubmit) {
    eventSubmit.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    const values = Object.fromEntries(new FormData(eventSubmit.currentTarget));
    values.startsAt = new Date(values.startsAt).toISOString();
    try {
      setEvent(await api.createEvent(values));
      setTiers([]);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  async function addTier(eventSubmit) {
    eventSubmit.preventDefault();
    const form = eventSubmit.currentTarget;
    setLoading(true);
    setError('');
    setNotice('');
    const values = Object.fromEntries(new FormData(eventSubmit.currentTarget));
    values.priceCents = Math.round(Number(values.price) * 100);
    delete values.price;
    values.capacity = Number(values.capacity);
    try {
      const tier = await api.addTier(event.id, values);
      setTiers((current) => [...current, tier]);
      form.reset();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  async function publish() {
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await api.publishEvent(event.id);
      setEvent(result);
      setNotice('Your event is published.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="narrow">
      <h1>Organizer dashboard</h1>
      <PageMessage error={error} status={notice || (loading ? 'Saving…' : '')} />
      {!event ? (
        <form className="stack" onSubmit={create}>
          <h2>Create an event</h2>
          <label>Title <input name="title" required /></label>
          <label>City <input name="city" required /></label>
          <label>Venue <input name="venue" /></label>
          <label>Date and time <input name="startsAt" type="datetime-local" required /></label>
          <button className="primary" disabled={loading}>Create draft</button>
        </form>
      ) : (
        <section className="stack">
          <h2>{event.title}</h2>
          <p>{event.city} · {event.venue} · {event.status}</p>
          {event.status !== 'published' && (
            <>
              <form className="stack" onSubmit={addTier}>
                <h3>Add ticket tier</h3>
                <label>Name <input name="name" required /></label>
                <label>Price (₦) <input name="price" type="number" min="0" step="0.01" required /></label>
                <label>Capacity <input name="capacity" type="number" min="1" step="1" required /></label>
                <button disabled={loading}>Add tier</button>
              </form>
              {tiers.map((tier) => <p key={tier.id}>{tier.name} · {money(tier.priceCents)} · capacity {tier.capacity}</p>)}
              <button className="primary" disabled={loading || tiers.length === 0} onClick={publish}>Publish event</button>
            </>
          )}
        </section>
      )}
    </main>
  );
}

function money(cents) {
  return `₦${(cents / 100).toLocaleString('en-NG', { minimumFractionDigits: cents % 100 ? 2 : 0 })}`;
}

export default function App() {
  const [user, setUser] = useState(() => getSession()?.user ?? null);
  const path = location.pathname;

  function signOut() {
    clearSession();
    setUser(null);
    location.href = '/';
  }

  function authenticated(result) {
    saveSession(result);
    setUser(result.user);
    if (result.user.role === 'organizer') location.href = '/organizer.html';
    else if (result.user.role === 'staff') location.href = '/checkin.html';
    else location.href = '/tickets.html';
  }

  let page;
  if (path === '/login.html') page = <AuthPage onAuthenticated={authenticated} />;
  else if (path === '/tickets.html') page = user?.role === 'attendee' ? <TicketsPage /> : <main><h1>Sign in as an attendee to see your tickets.</h1><a href="/login.html">Log in</a></main>;
  else if (path === '/organizer.html') page = user?.role === 'organizer' ? <OrganizerPage /> : <main><h1>Organizer access required.</h1><a href="/login.html">Log in</a></main>;
  else if (path === '/checkin.html') page = user?.role === 'staff' ? <CheckinPage /> : <main><h1>Staff access required.</h1><a href="/login.html">Log in</a></main>;
  else if (path === '/event.html') page = <EventPage user={user} />;
  else page = <EventList />;

  return (
    <div className="app">
      <Header user={user} onSignOut={signOut} />
      {page}
    </div>
  );
}
