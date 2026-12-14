import { useEffect, useRef, useState } from 'react';
import * as api from './api.js';
import { renderQrDataUrl } from '../../public/js/qr.js';
import { clearSession, getSession, saveSession } from './session.js';
import './App.css';

const DAY_MS = 24 * 60 * 60 * 1000;
const EVENT_PAGE_SIZE = 20;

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
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [loadMoreError, setLoadMoreError] = useState('');
  const [filters, setFilters] = useState({ q: '', city: '', maxPrice: '', sort: 'date' });
  const requestGeneration = useRef(0);

  useEffect(() => {
    let active = true;
    ++requestGeneration.current;
    setLoading(true);
    setLoadingMore(false);
    setError('');
    setLoadMoreError('');
    setEvents([]);
    setTotal(0);
    const criteria = {
      q: filters.q,
      city: filters.city,
      sort: filters.sort,
      maxPriceCents: filters.maxPrice === '' ? undefined : Math.round(Number(filters.maxPrice) * 100),
      limit: EVENT_PAGE_SIZE,
      offset: 0,
    };
    api.listEvents(criteria)
      .then(({ events: results, total: resultTotal }) => {
        if (active) {
          setEvents(results);
          setTotal(resultTotal);
        }
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [filters]);

  async function loadMore() {
    if (loadingMore || events.length >= total) return;
    const generation = requestGeneration.current;
    setLoadingMore(true);
    setLoadMoreError('');
    try {
      const { events: results, total: resultTotal } = await api.listEvents({
        q: filters.q,
        city: filters.city,
        sort: filters.sort,
        maxPriceCents: filters.maxPrice === '' ? undefined : Math.round(Number(filters.maxPrice) * 100),
        limit: EVENT_PAGE_SIZE,
        offset: events.length,
      });
      if (generation === requestGeneration.current) {
        setEvents((current) => [...current, ...results]);
        setTotal(resultTotal);
      }
    } catch (cause) {
      if (generation === requestGeneration.current) setLoadMoreError(cause.message);
    } finally {
      if (generation === requestGeneration.current) setLoadingMore(false);
    }
  }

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
      <PageMessage
        status={loading ? 'Loading events…' : `Showing ${events.length} of ${total} events`}
        error={error}
      />
      {!loading && !error && (
        <>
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
          {loadMoreError && <PageMessage error={loadMoreError} />}
          {events.length < total && (
            <div className="load-more">
              <button type="button" onClick={loadMore} disabled={loadingMore}>
                {loadingMore ? 'Loading…' : 'Load more'}
              </button>
            </div>
          )}
        </>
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
      setError(user ? 'Only attendees can join a waitlist.' : 'Log in as an attendee to join a waitlist.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await api.joinWaitlist(tierId, Number(quantity));
      setNotice(`You joined the waitlist at position ${result.position}.`);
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
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => (tier.seatsLeft < 1 ? joinWaitlist(tier.id) : book(tier.id))}
                >
                  {tier.seatsLeft < 1 ? 'Join waitlist' : 'Book tickets'}
                </button>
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

function OfferCard({ offer, onAccept, disabled }) {
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.ceil((new Date(offer.expiresAt).getTime() - Date.now()) / 1000)),
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft(Math.max(0, Math.ceil((new Date(offer.expiresAt).getTime() - Date.now()) / 1000)));
    }, 1000);
    return () => clearInterval(timer);
  }, [offer.expiresAt]);

  const countdown = `${String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:${String(secondsLeft % 60).padStart(2, '0')}`;
  return (
    <li className="card">
      <h2>Waitlist offer</h2>
      <p>{offer.quantity} ticket(s) are held for you.</p>
      <p className="countdown" role="timer">
        {secondsLeft ? `Accept within ${countdown}` : 'This offer has expired.'}
      </p>
      <button className="primary" disabled={disabled || secondsLeft === 0} onClick={() => onAccept(offer.id)}>
        Accept
      </button>
    </li>
  );
}

function TicketsPage() {
  const [bookings, setBookings] = useState([]);
  const [offers, setOffers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(null);
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setLoading(true);
    setError('');
    try {
      const [bookingResult, offerResult] = await Promise.all([api.listBookings(), api.listWaitlistOffers()]);
      setBookings(bookingResult.bookings);
      setOffers(offerResult.offers);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function previewCancel(reference) {
    setError('');
    try {
      const quote = await api.refundQuote(reference);
      setConfirming(quote);
    } catch (cause) {
      setError(cause.message);
    }
  }

  async function cancel(reference) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const updated = await api.cancel(reference);
      setConfirming(null);
      if (updated.status === 'refunded') {
        setNotice(`Booking ${reference} cancelled. Refund issued: ${money(updated.refundAmountCents ?? 0)}.`);
      } else {
        setNotice(`Booking ${reference} cancelled.`);
      }
      await refresh();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  async function acceptOffer(offerId) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api.acceptWaitlistOffer(offerId);
      setNotice('Waitlist offer accepted. Your booking is ready to pay.');
      await refresh();
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main>
      <h1>My tickets</h1>
      <PageMessage
        status={notice || (loading ? 'Loading your bookings…' : bookings.length || offers.length ? '' : 'You have no bookings yet.')}
        error={error}
      />
      {confirming && (
        <section className="card" aria-live="polite">
          <h2>Confirm cancellation</h2>
          <p>Refund due: {money(confirming.refundAmountCents)}</p>
          <button className="primary" disabled={busy} onClick={() => cancel(confirming.reference)}>
            Confirm cancellation
          </button>{' '}
          <button disabled={busy} onClick={() => setConfirming(null)}>Keep booking</button>
        </section>
      )}
      {offers.length > 0 && (
        <section>
          <h2>Waitlist offers</h2>
          <ul className="event-list">
            {offers.map((offer) => (
              <OfferCard key={offer.id} offer={offer} onAccept={acceptOffer} disabled={busy} />
            ))}
          </ul>
        </section>
      )}
      {!loading && <ul className="event-list">
        {bookings.map((booking) => (
          <li className="card" key={booking.reference}>
            <h2>{booking.reference}</h2>
            <p>{booking.quantity} ticket(s) · {money(booking.amountCents)}</p>
            <p>Status: {booking.status}</p>
            {booking.status === 'paid' && booking.ticketToken && (
              <img
                className="ticket-qr"
                src={renderQrDataUrl(booking.ticketToken)}
                alt={`QR code for booking ${booking.reference}`}
              />
            )}
            {['pending', 'paid'].includes(booking.status) && (
              <button disabled={busy} onClick={() => previewCancel(booking.reference)}>Cancel booking</button>
            )}
          </li>
        ))}
      </ul>}
    </main>
  );
}

function CheckinPage() {
  const [code, setCode] = useState('');
  const [eventId, setEventId] = useState('');
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState(null);
  const videoRef = useRef(null);

  useEffect(() => {
    if (!scanning) return undefined;
    let active = true;
    let stream;
    const video = videoRef.current;

    async function startScanning() {
      if (!window.BarcodeDetector || !navigator.mediaDevices?.getUserMedia) {
        setError('QR scanning is not supported here. Paste the ticket code instead.');
        setScanning(false);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
        if (!active || !video) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.srcObject = stream;
        await video.play();
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const scanFrame = async () => {
          if (!active || !video) return;
          if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            try {
              const codes = await detector.detect(video);
              if (codes[0]?.rawValue) {
                setCode(codes[0].rawValue);
                setScanning(false);
                return;
              }
            } catch (cause) {
              setError(`Could not read the QR code: ${cause.message}`);
              setScanning(false);
              return;
            }
          }
          if (active) requestAnimationFrame(scanFrame);
        };
        requestAnimationFrame(scanFrame);
      } catch (cause) {
        setError(`Camera access failed: ${cause.message}. Paste the ticket code instead.`);
        setScanning(false);
      }
    }

    startScanning();
    return () => {
      active = false;
      stream?.getTracks().forEach((track) => track.stop());
      if (video) {
        video.pause();
        video.srcObject = null;
      }
    };
  }, [scanning]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    setResult(null);
    try {
      const body = { token: code.trim() };
      if (eventId.trim()) body.eventId = eventId.trim();
      setResult(await api.checkIn(body));
      setNotice('Ticket accepted.');
      setCode('');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="narrow">
      <h1>Staff check-in</h1>
      <PageMessage error={error} status={notice} />
      <form className="stack" onSubmit={submit}>
        <label>Ticket code
          <textarea
            name="ticketCode"
            rows="4"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
            autoComplete="off"
          />
        </label>
        <label>Expected event ID (optional)
          <input value={eventId} onChange={(event) => setEventId(event.target.value)} />
        </label>
        {scanning && <video ref={videoRef} className="scanner-video" muted playsInline aria-label="QR scanner" />}
        <div className="button-row">
          <button type="button" disabled={busy} onClick={() => { setError(''); setScanning((value) => !value); }}>
            {scanning ? 'Stop camera' : 'Scan QR code'}
          </button>
          <button className="primary" disabled={busy || !code.trim()}>
            {busy ? 'Checking…' : 'Check in ticket'}
          </button>
        </div>
      </form>
      {result && (
        <section className="card checkin-result" aria-live="polite">
          <h2>Checked in</h2>
          <p>{result.eventTitle} · {result.tierName}</p>
          <p>Booking {result.reference} · {result.quantity} ticket(s)</p>
          <p>Admitted at {new Date(result.checkedInAt).toLocaleString()}</p>
        </section>
      )}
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
