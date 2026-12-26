import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowUpRight, BriefcaseBusiness, CalendarDays, ChevronRight, Copy, ListChecks, Luggage, MapPin, Moon, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Settings as SettingsIcon, Sun, Trash2, Upload } from 'lucide-react';
import { tripPhase } from '../shared/dates';
import { tripFields, type Category, type DatabaseStatus, type Trip, type TripInput, type TripTemplate } from '../shared/model';
import { MaxTripFileSize } from '../shared/contracts';
import { api } from './api';
import { prepareOffline } from './offline';
import { createAppSync } from './latest';
import { loadSettings, saveSetting } from './settings';
import { Checklist, type TripDetail } from './Checklist';
import { ResetTemplates, Rules } from './Rules';
import { TripForm } from './TripForm';
import { Countdown, ErrorLine, formatDate, Modal, Progress, showError, useNow, type TempUnit } from './ui';

type Page = 'trips' | 'rules' | 'settings' | `trip/${number}`;
type Theme = 'dark' | 'light';
type TripDialog = { action: 'create' } | { action: 'edit' | 'delete' | 'duplicate'; trip: Trip };
const phases = { 'pre-trip': 'Upcoming', 'on-trip': 'On trip', 'return-packing': 'Return packing' };

function pageFromHash(): Page {
  const page = location.hash.slice(2);
  if (page === 'rules' || page === 'settings' || /^trip\/\d+$/.test(page)) return page as Page;
  return 'trips';
}

export function App() {
  const [page, setPage] = useState(pageFromHash);
  const [trips, setTrips] = useState<Trip[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [templates, setTemplates] = useState<TripTemplate[]>([]);
  const [detail, setDetail] = useState<TripDetail | null>(null);
  const [dialog, setDialog] = useState<TripDialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [collapsed, updateCollapsed] = useState(false);
  const [offline, setOffline] = useState<boolean | null>(null);
  useEffect(() => {
    if (!window.packMate && import.meta.env.PROD) void prepareOffline().then(setOffline);
  }, []);
  const [theme, updateTheme] = useState<Theme>(() => matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const [unit, updateUnit] = useState<TempUnit>('fahrenheit');
  const defaultTheme = useRef(theme);
  const workspace = useRef<HTMLElement>(null);
  const sync = useRef(createAppSync<Trip, Category, TripTemplate, TripDetail>());
  const now = useNow();
  const tripId = page.startsWith('trip/') ? Number(page.slice(5)) : null;
  sync.current.selectTrip(tripId);

  function navigate(next: Page) {
    location.hash = '/' + next;
  }

  useEffect(() => {
    function update() { setPage(pageFromHash()); }
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  useEffect(() => {
    void loadSettings(defaultTheme.current).then(settings => {
      updateTheme(settings.theme);
      updateUnit(settings.temperatureUnit);
      updateCollapsed(settings.sidebar === 'collapsed');
    }, error => setError(showError(error)));
  }, []);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);

  function setTheme(value: Theme) {
    updateTheme(value);
    void saveSetting('theme', value).catch(error => setError(showError(error)));
  }

  function setUnit(value: TempUnit) {
    updateUnit(value);
    void saveSetting('temperatureUnit', value).catch(error => setError(showError(error)));
  }

  function toggleSidebar() {
    updateCollapsed(!collapsed);
    void saveSetting('sidebar', collapsed ? 'expanded' : 'collapsed').catch(error => setError(showError(error)));
  }

  useEffect(() => { if (workspace.current) workspace.current.scrollTop = 0; }, [page]);

  async function refresh() {
    await sync.current.refresh({
      listTrips: () => api.listTrips(),
      listCategories: () => api.listCategories(),
      listTripTemplates: () => api.listTripTemplates(),
      setTrips,
      setCategories,
      setTemplates,
    });
  }

  useEffect(() => { void refresh().catch(error => setError(showError(error))); }, []);

  useEffect(() => {
    void sync.current.loadTrip(tripId, {
      getTrip: id => api.getTrip(id),
      setDetail,
      setDetailError: value => setDetailError(value === null ? null : showError(value)),
    });
    return () => { sync.current.invalidateDetail(); };
  }, [tripId]);

  async function reloadTrip(targetTripId: number) {
    await sync.current.reloadTrip(targetTripId, {
      getTrip: id => api.getTrip(id),
      listTrips: () => api.listTrips(),
      setDetail,
      setTrips,
    });
  }

  function finishTripDialog(id?: number) {
    setDialog(null);
    if (id !== undefined) navigate(`trip/${id}`);
    const reload = id !== undefined && id === tripId ? () => reloadTrip(id) : refresh;
    void reload().catch(error => setError(showError(error)));
  }

  async function saveTrip(input: TripInput) {
    if (dialog?.action === 'edit') {
      await api.updateTrip(dialog.trip.id, input);
      finishTripDialog(tripId === dialog.trip.id ? tripId : undefined);
    } else {
      finishTripDialog(await api.createTrip(input));
    }
  }

  const tripNavigation = page === 'trips' || tripId !== null;
  return <div className={collapsed ? 'shell is-collapsed' : 'shell'}>
    <aside className="sidebar">
      <div className="brand"><div className="brand-icon"><Luggage size={17} /></div><span>Pack Mate</span>
        <button className="icon quiet sidebar-toggle" onClick={toggleSidebar} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
        </button>
      </div>
      <nav aria-label="Main navigation">
        <button className="quiet nav-item" aria-current={tripNavigation ? 'page' : undefined} onClick={() => navigate('trips')} title="Trips">
          <BriefcaseBusiness size={16} /><span>Trips</span><small className="mono">{trips?.length ?? 0}</small>
        </button>
        <button className="quiet nav-item" aria-current={page === 'rules' ? 'page' : undefined} onClick={() => navigate('rules')} title="Packing rules">
          <ListChecks size={17} /><span>Packing rules</span>
        </button>
        <button className="quiet nav-item" aria-current={page === 'settings' ? 'page' : undefined} onClick={() => navigate('settings')} title="Settings">
          <SettingsIcon size={16} /><span>Settings</span>
        </button>
      </nav>
      {trips && trips.length > 0 && <div className="recent"><h2>Recent trips</h2>{trips.slice(0, 8).map(trip => <button className="quiet" key={trip.id}
        aria-current={tripId === trip.id ? 'page' : undefined} onClick={() => navigate(`trip/${trip.id}`)}><span>{trip.name}</span><ChevronRight size={13} /></button>)}</div>}
      <footer className="sidebar-footer"><button className="quiet nav-item" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'} aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}>
        {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />} <span>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
      </button></footer>
    </aside>
    <main className="workspace" ref={workspace}>
      {offline === false && <p className="error">Offline access unavailable. Reopen this page online before leaving.</p>}
      <ErrorLine error={error} />
      {error && <button onClick={() => { setError(null); void refresh().catch(error => setError(showError(error))); }}>Retry</button>}
      {page === 'trips' && <Trips trips={trips} now={now} open={trip => navigate(`trip/${trip.id}`)} showDialog={setDialog} imported={finishTripDialog} />}
      {page === 'trips' && !window.packMate && <p className="storage-note muted">
        {offline && <strong>Ready offline · </strong>}Trips stay in this browser. Export a backup before clearing site data or switching devices.
      </p>}
      {page === 'rules' && <Rules categories={categories} changed={refresh} />}
      {page === 'settings' && <Settings theme={theme} setTheme={setTheme} unit={unit} setUnit={setUnit} changed={refresh} />}
      {tripId !== null && (detailError ? <><ErrorLine error={detailError} /><button onClick={() => navigate('trips')}>Back to trips</button></>
        : detail?.trip.id === tripId ? <Checklist key={tripId} detail={detail} categories={categories} now={now} unit={unit}
          back={() => navigate('trips')} edit={() => setDialog({ action: 'edit', trip: detail.trip })} reload={() => reloadTrip(detail.trip.id)} />
          : <p className="empty compact">Loading trip…</p>)}
    </main>
    {(dialog?.action === 'create' || dialog?.action === 'edit') && <TripForm key={dialog.action === 'create' ? 'create' : dialog.trip.id}
      trip={dialog.action === 'edit' ? dialog.trip : undefined} save={saveTrip} templates={templates} close={() => setDialog(null)} unit={unit} />}
    {(dialog?.action === 'delete' || dialog?.action === 'duplicate') && <TripAction action={dialog.action} trip={dialog.trip}
      close={() => setDialog(null)} after={finishTripDialog} />}
  </div>;
}

function Trips({ trips, open, now, showDialog, imported }: {
  trips: Trip[] | null; open: (trip: Trip) => void; now: Date; showDialog: (dialog: TripDialog) => void;
  imported: (id: number) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  async function importTrip(file: File) {
    setImportError(null);
    if (file.size > MaxTripFileSize) {
      setImportError('This trip file is larger than 2 MB.');
      return;
    }
    setImporting(true);
    try {
      imported(await api.importTrip(await file.text()));
    } catch (error) {
      setImportError(showError(error));
    } finally {
      setImporting(false);
    }
  }

  return <>
    <header className="page-head"><div><h1>{window.packMate ? 'Trips' : 'Pack Mate'}</h1>
      <p className="subline">{trips?.length ?? 0} {(trips?.length ?? 0) === 1 ? 'trip' : 'trips'}</p></div>
      <div className="page-actions">
        <input type="file" accept=".json,application/json" aria-label="Pack Mate trip file" hidden ref={fileInput} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void importTrip(file);
        }} />
        <button disabled={importing} onClick={() => fileInput.current?.click()}><Upload size={14} /> Import trip</button>
        <button className="primary" onClick={() => showDialog({ action: 'create' })}><Plus size={16} /> New trip</button>
      </div>
    </header>
    <ErrorLine error={importError} />
    {trips === null ? <p className="empty">Loading trips…</p> : trips.length === 0 ? <section className="empty home-empty">
      <div className="empty-icon"><Luggage size={23} /></div><h2>No trips yet</h2>
      <p>Choose a trip template or start with your own travel details.</p>
      <button className="primary" onClick={() => showDialog({ action: 'create' })}><Plus size={15} /> Create trip</button>
    </section> : <div className="trips-table">
      <div className="trip-columns table-head"><span>Trip</span><span>Phase</span><span>Progress</span><span>Countdown</span><span /></div>
      {trips.map(trip => {
        const phase = tripPhase(trip, now);
        const returning = phase === 'return-packing';
        return <div key={trip.id} className="trip-columns trip-record">
          <button className="quiet trip-link" onClick={() => open(trip)}><span className="trip-record-icon"><Luggage size={17} /></span>
            <span><strong>{trip.name}</strong><small className="muted">{trip.destination ? <><MapPin size={12} /> {trip.destination.display_name}</>
              : trip.start_date ? <><CalendarDays size={12} /> {formatDate(trip.start_date)}{trip.end_date ? ` – ${formatDate(trip.end_date)}` : ''}</>
              : tripFields.travel_mode.values[trip.travel_mode]}</small></span><ArrowUpRight size={13} className="trip-arrow" />
          </button>
          <span className={returning ? 'pill returning' : 'pill'}>{phases[phase]}</span>
          <div><Progress packed={returning ? trip.return_packed : trip.packed_items} total={returning ? trip.return_total : trip.total_items} />
            <small className="muted">{trip.essential_packed}/{trip.essential_total} outbound essentials</small></div>
          <div><Countdown date={phase === 'pre-trip' ? trip.start_date : trip.end_date}
            time={phase === 'pre-trip' ? trip.departure_time : trip.return_departure_time} now={now} returning={phase !== 'pre-trip'} /></div>
          <div className="record-actions">{([[Pencil, 'edit'], [Copy, 'duplicate'], [Trash2, 'delete']] as const).map(([Icon, action]) =>
            <button key={action} className="icon quiet" title={action + ' trip'} aria-label={`${action} ${trip.name}`} onClick={() => showDialog({ action, trip })}><Icon /></button>)}</div>
        </div>;
      })}
    </div>}
  </>;
}

function TripAction({ action, trip, after, close }: {
  action: 'delete' | 'duplicate'; trip: Trip; after: (id?: number) => void; close: () => void;
}) {
  const deleting = action === 'delete';
  const [name, setName] = useState(trip.name + ' (copy)');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      if (deleting) { await api.deleteTrip(trip.id); after(); }
      else after(await api.duplicateTrip(trip.id, name));
    } catch (error) { setError(showError(error)); setBusy(false); }
  }
  return <Modal title={deleting ? 'Delete trip?' : 'Duplicate trip'} close={busy ? () => undefined : close}>
    <form className="form" onSubmit={submit}>
      {deleting ? <p>Delete {trip.name} and both of its packing checklists?</p>
        : <label>Trip name<input required autoFocus value={name} onChange={event => setName(event.target.value)} /></label>}
      <ErrorLine error={error} /><footer className="modal-actions"><button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button type="submit" className={deleting ? 'danger' : 'primary'} disabled={busy}>{deleting ? 'Delete trip' : 'Duplicate trip'}</button></footer>
    </form>
  </Modal>;
}

function Settings({ theme, setTheme, unit, setUnit, changed }: {
  theme: Theme; setTheme: (theme: Theme) => void; unit: TempUnit; setUnit: (unit: TempUnit) => void; changed: () => Promise<void>;
}) {
  const [status, setStatus] = useState<DatabaseStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reset, setReset] = useState(false);
  async function load() { setStatus(await api.databaseStatus()); }
  useEffect(() => { void load().catch(error => setError(showError(error))); }, []);

  return <>
    <header className="page-head"><div><h1>Settings</h1></div></header>
    <div className="settings">
      <section><h2>Appearance</h2><div className="setting"><span>Theme</span><div className="segmented">
        <button aria-pressed={theme === 'dark'} onClick={() => setTheme('dark')}><Moon size={14} /> Dark</button>
        <button aria-pressed={theme === 'light'} onClick={() => setTheme('light')}><Sun size={14} /> Light</button>
      </div></div></section>
      <section><h2>Weather</h2><div className="setting"><span>Temperature unit</span><div className="segmented">
        <button aria-pressed={unit === 'fahrenheit'} onClick={() => setUnit('fahrenheit')}>Fahrenheit</button>
        <button aria-pressed={unit === 'celsius'} onClick={() => setUnit('celsius')}>Celsius</button>
      </div></div></section>
      <section><h2>Local database</h2><ErrorLine error={error} />
        {status && <dl className="database-stats">{Object.entries({
          'Schema migrations': status.migrations, Categories: status.categories,
          'Item templates': status.itemTemplates, 'Trip templates': status.tripTemplates,
        }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="mono">{value}</dd></div>)}</dl>}
        <div className="setting"><span>Restore built-in packing rules</span><button className="danger" onClick={() => setReset(true)}>Reset templates</button></div>
      </section>
    </div>
    {reset && <ResetTemplates close={() => setReset(false)} after={async () => { await Promise.all([load(), changed()]); }} />}
  </>;
}
