import { useEffect, useRef, useState, type FormEvent } from 'react';
import { MapPin, X } from 'lucide-react';
import { calendarDays, durationForDays } from '../shared/dates';
import { tripFields, type Location, type TripField, type TripInput, type TripTemplate, type WeatherForecast } from '../shared/model';
import { forecastForDates, suggestedClimate } from '../shared/climate';
import { api } from './api';
import { ErrorLine, ForecastStrip, Modal, showError, type TempUnit } from './ui';

const blank: TripInput = {
  name: '', template_id: null, travel_mode: 'flight_carry_on', purpose: 'pleasure',
  climate: 'warm', duration: 'weekend', distance: 'far', companions: 'solo',
  photo_gear_level: 'minimal', start_date: null, end_date: null, departure_time: null,
  return_departure_time: null, notes: null, destination: null,
};

const travelFields: TripField[] = ['travel_mode', 'purpose', 'distance', 'companions'];
const packingFields: TripField[] = ['climate', 'duration', 'photo_gear_level'];

export function TripForm({ trip, templates, close, save, unit }: {
  trip?: TripInput; templates: TripTemplate[]; close: () => void;
  save: (input: TripInput) => Promise<void>; unit: TempUnit;
}) {
  const [input, setInput] = useState(() => trip ?? blank);
  const [step, setStep] = useState(0);
  const [query, setQuery] = useState('');
  const [locations, setLocations] = useState<Location[]>([]);
  const [finding, setFinding] = useState(false);
  const [searched, setSearched] = useState(false);
  const [weatherEnabled, setWeatherEnabled] = useState(Boolean(globalThis.window?.packMate));
  const [forecast, setForecast] = useState<WeatherForecast | null>(null);
  const [weatherError, setWeatherError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const chosenClimate = useRef(false);
  const span = calendarDays(input.start_date, input.end_date);
  const dateError = span !== null && span < 0;
  const days = span !== null && span >= 0 ? span + 1 : null;
  const forecastDays = input.start_date || input.end_date ? 16 : 7;
  const forecastClimate = forecast && suggestedClimate(forecastForDates(forecast, input));
  const climate = !trip && !chosenClimate.current && forecastClimate ? forecastClimate : input.climate;

  function setField<K extends keyof TripInput>(field: K, value: TripInput[K]) {
    setInput(current => ({ ...current, [field]: value }));
  }

  function setDate(field: 'start_date' | 'end_date', value: string) {
    setInput(current => {
      const next = { ...current, [field]: value || null };
      const nextSpan = calendarDays(next.start_date, next.end_date);
      if (nextSpan !== null && nextSpan >= 0) next.duration = durationForDays(nextSpan + 1);
      return next;
    });
  }

  useEffect(() => {
    if (query.trim().length < 2 || input.destination) return;
    let current = true;
    const timer = window.setTimeout(() => {
      setFinding(true);
      void api.searchLocations(query).then(results => {
        if (current) setLocations(results);
      }, error => {
        if (current) setWeatherError(showError(error));
      }).finally(() => {
        if (current) { setFinding(false); setSearched(true); }
      });
    }, 250);
    return () => { current = false; window.clearTimeout(timer); };
  }, [query, input.destination]);

  useEffect(() => {
    if (!weatherEnabled || !input.destination) return;
    let current = true;
    setForecast(null);
    setWeatherError(null);
    void api.forecast(input.destination, forecastDays, true).then(weather => {
      if (current) setForecast(weather);
    }, error => { if (current) setWeatherError(showError(error)); });
    return () => { current = false; };
  }, [weatherEnabled, input.destination, forecastDays]);

  function selectLocation(location: Location | null) {
    setWeatherEnabled(true);
    setField('destination', location);
    setLocations([]);
    setQuery('');
    setFinding(false);
    setSearched(false);
    setForecast(null);
    setWeatherError(null);
  }

  function chooseTemplate(id: number) {
    const template = templates.find(value => value.id === id);
    if (!template) {
      chosenClimate.current = false;
      return setField('template_id', null);
    }
    const { id: template_id, name, ...params } = template;
    chosenClimate.current = true;
    const previousName = templates.find(value => value.id === input.template_id)?.name;
    setInput(current => ({
      ...current, ...params, template_id, duration: days ? durationForDays(days) : params.duration,
      name: !current.name || current.name === previousName ? name : current.name,
    }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !input.name.trim() || dateError) return;
    if (!trip && step < 2) { setStep(step + 1); return; }
    setError(null);
    setSaving(true);
    try { await save({ ...input, climate }); }
    catch (error) { setError(showError(error)); setSaving(false); }
  }

  const field = (key: TripField) => <label key={key}>{tripFields[key].label}
    <select value={key === 'climate' ? climate : input[key]} onChange={event => {
      if (key === 'climate') chosenClimate.current = true;
      setField(key, event.target.value as TripInput[typeof key]);
    }}>
      {Object.entries(tripFields[key].values).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
    </select>
  </label>;

  return <Modal title={trip ? 'Edit trip' : 'New trip'} close={saving ? () => undefined : close}>
    <form onSubmit={submit} className="form">
      {!trip && <nav className="form-steps" aria-label="Trip setup">
        {['Details', 'Travel style', 'Packing'].map((label, i) => <button key={label}
          type="button" disabled={i > step} aria-current={i === step ? 'step' : undefined} onClick={() => setStep(i)}>{label}</button>)}
      </nav>}
      {(trip || step === 0) && <div className="form-section">
        {!trip && <label>Trip template<select value={input.template_id ?? ''} onChange={event => chooseTemplate(Number(event.target.value))}>
          <option value="">Custom trip</option>
          {templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
        </select></label>}
        <label>Trip name<input required value={input.name} onChange={event => setField('name', event.target.value)} autoFocus /></label>
        <div className="form-grid">
          <label>Departure date<input type="date" value={input.start_date ?? ''} onChange={event => setDate('start_date', event.target.value)} /></label>
          <label>Return date<input type="date" min={input.start_date ?? undefined} value={input.end_date ?? ''} onChange={event => setDate('end_date', event.target.value)} /></label>
          <label>Departure time<input type="time" value={input.departure_time ?? ''} onChange={event => setField('departure_time', event.target.value || null)} /></label>
          <label>Return departure time<input type="time" value={input.return_departure_time ?? ''} onChange={event => setField('return_departure_time', event.target.value || null)} /></label>
        </div>
        {dateError && <ErrorLine error="Return must be on or after departure." />}
        {days && !dateError ? <span className="muted">{days} packing {days === 1 ? 'day' : 'days'}</span> : null}
        {input.destination ? <div className="selection"><MapPin size={16} /><span>{input.destination.display_name}</span>
          <button type="button" className="icon" onClick={() => selectLocation(null)} aria-label="Clear destination"><X /></button></div>
          : <label>Destination<input type="search" placeholder="Search cities" value={query} onChange={event => {
            setQuery(event.target.value); setLocations([]); setFinding(false); setSearched(false); setWeatherError(null);
          }} /></label>}
        {input.destination && !weatherEnabled && <button type="button" onClick={() => setWeatherEnabled(true)}>Show forecast</button>}
        {!window.packMate && <small className="muted">Optional weather lookup sends city searches and destination coordinates to Open-Meteo. Offline, skip this and choose a climate.</small>}
        {finding && <small className="muted">Searching destinations…</small>}
        {!input.destination && searched && !locations.length && !weatherError && <small className="muted">No destinations found.</small>}
        {locations.length > 0 && <div className="suggestions">{locations.map(place => <button type="button"
          key={`${place.display_name}:${place.latitude},${place.longitude}`} onClick={() => selectLocation(place)}>{place.display_name}</button>)}</div>}
        <ErrorLine error={weatherError} />
        {forecast && <ForecastStrip weather={forecast} trip={input} unit={unit} />}
        <label>Notes<textarea rows={2} value={input.notes ?? ''} onChange={event => setField('notes', event.target.value || null)} /></label>
      </div>}
      {(trip || step === 1) && <div className="form-section"><div className="form-grid">{travelFields.map(field)}</div></div>}
      {(trip || step === 2) && <div className="form-section">
        <div className="form-grid">{packingFields.map(field)}</div>
        {forecastClimate ? <button type="button" className="align-start" onClick={() => { chosenClimate.current = true; setField('climate', forecastClimate); }}>
          Use forecast climate ({forecastClimate})
        </button> : null}
        {trip && <small className="muted">Your existing checklist stays as packed. Edit its items from the trip.</small>}
      </div>}
      <ErrorLine error={error} />
      <footer className="modal-actions">
        <button type="button" onClick={close} disabled={saving}>Cancel</button>
        {!trip && step > 0 && <button type="button" onClick={() => setStep(step - 1)}>Back</button>}
        <button type="submit" className="primary" disabled={saving || !input.name.trim() || Boolean(dateError)}>
          {saving ? 'Saving…' : trip ? 'Save trip' : step < 2 ? 'Next' : 'Create trip'}
        </button>
      </footer>
    </form>
  </Modal>;
}
