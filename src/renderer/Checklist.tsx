import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CheckCheck, ChevronDown, ChevronRight, CircleAlert, Download, Luggage, MapPin, Pencil, Plus, Search, Square, Timer, Trash2 } from 'lucide-react';
import { calendarDays, localDate, tripPhase } from '../shared/dates';
import { eligibleFor, packedFor, tripFields, type Category, type ItemInput, type PackingMode, type TripItem } from '../shared/model';
import { api } from './api';
import { PackingSession } from './PackingSession';
import { Countdown, ErrorLine, ForecastStrip, formatDate, formatTime, Modal, Progress, showError, type TempUnit } from './ui';

type Filter = 'All' | 'Unpacked' | 'Packed' | 'Essential';
export type TripDetail = Awaited<ReturnType<typeof api.getTrip>>;

export function Checklist({ detail, categories, now, unit, back, edit, reload }: {
  detail: TripDetail; categories: Category[]; now: Date; unit: TempUnit;
  back: () => void; edit: () => void; reload: () => Promise<void>;
}) {
  const { trip, items } = detail;
  const phase = tripPhase(trip, now);
  const [requested, setRequested] = useState<PackingMode | 'overview' | null>(null);
  const mode = requested ?? (phase === 'on-trip' ? 'overview' : phase === 'return-packing' ? 'return' : 'outbound');
  const [filter, setFilter] = useState<Filter>('All');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set());
  const [itemForm, setItemForm] = useState<{ category: number; item?: TripItem } | null>(null);
  const [guided, setGuided] = useState(false);
  const [weatherEnabled, setWeatherEnabled] = useState(Boolean(globalThis.window?.packMate));
  const [weather, setWeather] = useState<Awaited<ReturnType<typeof api.forecast>> | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bulkMenu, setBulkMenu] = useState(false);
  const [pendingItems, setPendingItems] = useState<Record<string, boolean>>({});
  const returning = mode === 'return';
  const search = query.trim().toLowerCase();
  const activeMode: PackingMode = returning ? 'return' : 'outbound';
  const byCategory = new Map<number, { total: number; packed: number; items: TripItem[] }>();
  let activeCount = 0;
  let essentialsTotal = 0;
  let essentialsPacked = 0;
  if (mode !== 'overview') {
    for (const item of items) {
      if (!eligibleFor(item, activeMode)) continue;
      activeCount++;
      const packed = packedFor(item, activeMode);
      if (item.is_essential) {
        essentialsTotal++;
        if (packed) essentialsPacked++;
      }
      let bucket = byCategory.get(item.category_id);
      if (!bucket) {
        bucket = { total: 0, packed: 0, items: [] };
        byCategory.set(item.category_id, bucket);
      }
      bucket.total++;
      if (packed) bucket.packed++;
      const matchesFilter = filter === 'All' || (filter === 'Essential' && item.is_essential)
        || (filter === 'Packed' && packed) || (filter === 'Unpacked' && !packed);
      if (matchesFilter && (!search || `${item.name} ${item.notes ?? ''}`.toLowerCase().includes(search))) {
        bucket.items.push(item);
      }
    }
  }
  const categoriesReady = categories.length > 0;
  const visibleCategories = categories.filter(category => (byCategory.get(category.id)?.items.length ?? 0) > 0);
  const packedCount = returning ? trip.return_packed : trip.packed_items;
  const totalCount = returning ? trip.return_total : trip.total_items;
  const destinationName = trip.destination?.display_name;
  const latitude = trip.destination?.latitude;
  const longitude = trip.destination?.longitude;
  const daysUntilReturn = calendarDays(localDate(now), trip.end_date);
  const forecastDays = trip.start_date || trip.end_date ? 16 : 7;

  useEffect(() => {
    setWeather(null);
    setWeatherError(null);
    if (!weatherEnabled || !destinationName || latitude === undefined || longitude === undefined) return;
    let current = true;
    void api.forecast({ name: destinationName, display_name: destinationName, latitude, longitude }, forecastDays)
      .then(result => { if (current) { setWeather(result); setWeatherError(null); } },
        error => { if (current) { setWeather(null); setWeatherError(showError(error)); } });
    return () => { current = false; };
  }, [weatherEnabled, destinationName, latitude, longitude, forecastDays]);

  function selectMode(value: PackingMode | 'overview') {
    setRequested(value);
    setFilter('All');
    setQuery('');
    setBulkMenu(false);
  }

  async function mutate(operation?: () => Promise<void>) {
    setError(null);
    try {
      await operation?.();
      await reload();
    } catch (error) { setError(showError(error)); }
  }

  async function packItem(id: number, mode: PackingMode, packed: boolean) {
    const key = `${mode}/${id}`;
    setPendingItems(current => ({ ...current, [key]: packed }));
    await mutate(() => api.setPacked(id, mode, packed));
    setPendingItems(current => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  function packCategory(category: number | null, packed: boolean) {
    if (mode === 'overview') return;
    setBulkMenu(false);
    void mutate(() => api.setCategoryPacked(trip.id, category, mode, packed));
  }

  function toggleCategory(id: number) {
    setCollapsed(current => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function exportTrip() {
    setError(null);
    const json = await api.exportTrip(trip.id);
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const download = document.createElement('a');
    download.href = url;
    download.download = `pack-mate-trip-${trip.id}.json`;
    download.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <>
    <header className="page-head trip-head">
      <div className="head-title"><button className="icon quiet" onClick={back} aria-label="Back to trips"><ArrowLeft /></button>
        <div><h1>{trip.name}</h1><div className="subline">
          <span>{tripFields.travel_mode.values[trip.travel_mode]}</span>
          {trip.start_date && <span>{formatDate(trip.start_date)}{trip.end_date && ` – ${formatDate(trip.end_date)}`}</span>}
          {destinationName && <span><MapPin size={13} /> {destinationName}</span>}
        </div></div>
      </div>
      <div className="page-actions">
        <button onClick={() => { void exportTrip().catch(error => setError(showError(error))); }}><Download size={14} /> Export trip</button>
        <button onClick={edit}><Pencil size={14} /> Edit trip</button>
      </div>
    </header>
    <div className="trip-meta">
      <nav className="segmented" aria-label="Trip view">
        {phase !== 'pre-trip' && <button type="button" aria-pressed={mode === 'overview'} onClick={() => selectMode('overview')}>On trip</button>}
        <button type="button" aria-pressed={mode === 'outbound'} onClick={() => selectMode('outbound')}>Outbound packing</button>
        <button type="button" aria-pressed={mode === 'return'} onClick={() => selectMode('return')}>Return packing</button>
      </nav>
      <Countdown date={mode === 'outbound' ? trip.start_date : trip.end_date}
        time={mode === 'outbound' ? trip.departure_time : trip.return_departure_time} now={now} returning={mode !== 'outbound'} />
    </div>
    {trip.notes && <p className="trip-notes muted">{trip.notes}</p>}
    {destinationName && !weatherEnabled && <p className="weather-prompt">
      <button onClick={() => setWeatherEnabled(true)}>Show forecast</button>
      <small className="muted">Sends destination coordinates to Open-Meteo.</small>
    </p>}
    {destinationName && weather?.location_name === destinationName && <ForecastStrip weather={weather} trip={trip} unit={unit} />}
    {destinationName && weatherError && <p className="muted weather-error">Forecast unavailable. {weatherError}</p>}
    <ErrorLine error={error} />
    {mode === 'overview' ? <section className="empty trip-overview">
      <Luggage size={30} /><h2>{phase === 'return-packing' ? 'Ready to head home?' : 'You’re on your trip'}</h2>
      <p>{trip.packed_items} items brought along, including {trip.essential_packed} essentials.</p>
      {daysUntilReturn !== null && daysUntilReturn >= 0 && <p>{daysUntilReturn} {daysUntilReturn === 1 ? 'day' : 'days'} until return.</p>}
      <Progress packed={trip.return_packed} total={trip.return_total} label="Return checklist" />
      <button className="primary" onClick={() => selectMode('return')}>Start return packing <ArrowRight size={15} /></button>
    </section> : <>
      <div className="checklist-progress">
        <Progress packed={packedCount} total={totalCount} label={returning ? 'Return checklist' : 'Packing progress'} />
        <span className="mono"><CircleAlert size={14} /> {essentialsPacked}/{essentialsTotal} essential</span>
        <span className="mono"><Timer size={14} /> {formatTime(trip.packing_time_seconds)}</span>
        <button disabled={!categoriesReady} onClick={() => { if (categoriesReady) setGuided(true); }}>Guided packing <ArrowRight size={14} /></button>
      </div>
      <div className="toolbar checklist-tools">
        <label className="search"><Search size={15} /><input type="search" aria-label="Search checklist" placeholder="Search checklist" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <div className="segmented" aria-label="Filter checklist">
          {(['All', 'Unpacked', 'Packed', 'Essential'] as Filter[]).map(value =>
            <button key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{value}</button>)}
        </div>
        <div className="toolbar-end">
          <div className="menu-wrap">
            <button aria-expanded={bulkMenu} onClick={() => setBulkMenu(value => !value)}>Bulk actions <ChevronDown size={14} /></button>
            {bulkMenu && <div className="pop-menu"><button onClick={() => packCategory(null, true)}>Pack all items</button>
              <button onClick={() => packCategory(null, false)}>Unpack all items</button></div>}
          </div>
          <button className="primary" disabled={!categoriesReady} onClick={() => setItemForm({ category: categories[0]?.id ?? 0 })}><Plus size={15} /> Add item</button>
        </div>
      </div>
      <div className="checklist">
        {visibleCategories.length === 0 && <div className="empty compact"><Luggage size={23} />
          <p>{activeCount ? 'No matching items.' : returning ? 'Pack items outbound or add a return-only item to start.' : 'This checklist has no items.'}</p>
        </div>}
        {visibleCategories.map(category => {
          const bucket = byCategory.get(category.id)!;
          const hidden = collapsed.has(category.id);
          return <section key={category.id} className="checklist-group">
            <header className="group-head">
              <button className="quiet group-toggle" aria-expanded={!hidden} onClick={() => toggleCategory(category.id)}>
                {hidden ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                <strong>{category.name}</strong>
                <span className="mono muted">{bucket.packed}/{bucket.total}</span>
              </button>
              <div className="group-actions">
                <button className="icon quiet" aria-label={`Add item to ${category.name}`} title="Add item" onClick={() => setItemForm({ category: category.id })}><Plus /></button>
                {bucket.packed < bucket.total && <button className="icon quiet" aria-label={`Pack ${category.name}`}
                  title="Pack category" onClick={() => packCategory(category.id, true)}><CheckCheck /></button>}
                {bucket.packed > 0 && <button className="icon quiet" aria-label={`Unpack ${category.name}`}
                  title="Unpack category" onClick={() => packCategory(category.id, false)}><Square /></button>}
              </div>
            </header>
            {!hidden && bucket.items.map(item => {
              const pending = pendingItems[`${mode}/${item.id}`];
              const packed = pending ?? packedFor(item, mode);
              return <div className="item-row" key={item.id}>
                <label className="item-name">
                  <input type="checkbox" checked={packed} disabled={pending !== undefined} onChange={event => {
                    void packItem(item.id, mode, event.currentTarget.checked);
                  }} aria-label={`Pack ${item.name}`} />
                  <span className={packed ? 'checked' : ''}>{item.name}</span>
                  {item.is_essential && <CircleAlert className="essential" size={13} aria-label="Essential" />}
                  {item.is_return_only && <small className="pill">Return only</small>}
                  {item.is_user_added && !item.is_return_only && <small className="pill">Custom</small>}
                </label>
                <span className="notes muted" title={item.notes ?? undefined}>{item.notes}</span>
                <span className="mono qty" title="Quantity">{item.quantity}</span>
                <button className="icon quiet" title="Edit item" aria-label={`Edit ${item.name}`} onClick={() => setItemForm({ category: category.id, item })}><Pencil /></button>
              </div>;
            })}
          </section>;
        })}
      </div>
    </>}
    {guided && categoriesReady && mode !== 'overview' && <PackingSession trip={trip} items={items} categories={categories} mode={mode}
      finish={() => { setGuided(false); void mutate(); }} />}
    {itemForm && mode !== 'overview' && <ItemForm categories={categories} initial={itemForm} returning={returning}
      close={() => setItemForm(null)} save={async input => {
        if (itemForm.item) await api.updateItem(itemForm.item.id, input);
        else await api.addItem(trip.id, mode, input);
        setItemForm(null);
        await mutate();
      }} remove={async id => { await api.deleteItem(id); setItemForm(null); await mutate(); }} />}
  </>;
}

function ItemForm({ categories, initial, returning, close, save, remove }: {
  categories: Category[]; initial: { category: number; item?: TripItem }; returning: boolean;
  close: () => void; save: (item: ItemInput) => Promise<void>; remove: (id: number) => Promise<void>;
}) {
  const [input, setInput] = useState<ItemInput>(() => initial.item ?? { category_id: initial.category, name: '', quantity: 1, is_essential: false, notes: null });
  const categoryId = input.category_id || categories[0]?.id || 0;
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  async function commit(action: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try { await action(); }
    catch (error) { setError(showError(error)); setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void commit(() => save({ ...input, category_id: categoryId }));
  }

  return <Modal title={initial.item ? 'Edit item' : returning ? 'Add return-only item' : 'Add item'} close={busy ? () => undefined : close}>
    <form className="form" onSubmit={submit}>
      <label>Item name<input required autoFocus value={input.name} onChange={event => setInput({ ...input, name: event.target.value })} /></label>
      <div className="form-grid">
        <label>Category<select value={categoryId} onChange={event => setInput({ ...input, category_id: Number(event.target.value) })}>
          {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
        </select></label>
        <label>Quantity<input type="number" min={1} value={input.quantity || ''} required onChange={event => setInput({ ...input, quantity: Number(event.target.value) })} /></label>
      </div>
      <label className="checkbox"><input type="checkbox" checked={input.is_essential} onChange={event => setInput({ ...input, is_essential: event.target.checked })} /> Essential</label>
      <label>Notes<textarea rows={2} value={input.notes ?? ''} onChange={event => setInput({ ...input, notes: event.target.value || null })} /></label>
      <ErrorLine error={error} />
      {confirm && <p className="error">Remove this item from the trip?</p>}
      <footer className="modal-actions">
        {initial.item && <button type="button" className="danger push-left" disabled={busy} onClick={() => {
          if (confirm && initial.item) { const id = initial.item.id; void commit(() => remove(id)); }
          else setConfirm(true);
        }}><Trash2 size={14} /> {confirm ? 'Confirm removal' : 'Remove item'}</button>}
        <button type="button" onClick={close} disabled={busy}>Cancel</button><button type="submit" className="primary" disabled={busy}>Save item</button>
      </footer>
    </form>
  </Modal>;
}
