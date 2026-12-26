import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSun, Snowflake, Sun, X } from 'lucide-react';
import { countdown } from '../shared/dates';
import { forecastForDates } from '../shared/climate';
import type { TripInput, WeatherForecast } from '../shared/model';

export function useNow(interval = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), interval);
    return () => window.clearInterval(timer);
  }, [interval]);
  return now;
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} aria-label={title} onCancel={event => { event.preventDefault(); close(); }}>
    <header className="modal-head"><h2>{title}</h2><button className="icon" type="button" onClick={close} aria-label="Close"><X /></button></header>
    {children}
  </dialog>;
}

export function ErrorLine({ error }: { error: string | null }) {
  return error && <p className="error" role="alert">{error}</p>;
}

export function showError(error: unknown): string {
  return error instanceof Error ? error.message.replace(/^Error invoking remote method 'pack-mate': Error: /, '') : String(error);
}

export function Progress({ packed, total, label }: { packed: number; total: number; label?: string }) {
  const percent = total ? Math.round(packed * 100 / total) : 0;
  return <div className="progress">
    {label && <span>{label}</span>}
    <progress value={packed} max={total || 1} aria-label={label ?? 'Packing progress'} />
    <span className="mono">{packed}/{total}</span>
    {label && <span className="mono muted">{percent}%</span>}
  </div>;
}

export function Countdown({ date, time, now, returning = false }: { date: string | null; time: string | null; now: Date; returning?: boolean }) {
  const value = date ? countdown(date, time, now) : null;
  if (!value) return null;
  return <span className={value.urgent ? 'countdown urgent' : 'countdown'}>
    {value.past ? (returning ? 'Time to go' : 'Trip started') : <>
      <strong className="mono">{value.text}</strong> {returning ? 'until return' : 'until departure'}
    </>}
  </span>;
}

export function formatDate(date: string) {
  return new Date(date + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return `${seconds}s`;
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export type TempUnit = 'fahrenheit' | 'celsius';
const weatherIcons = {
  sun: Sun, cloud: Cloud, 'cloud-drizzle': CloudDrizzle, 'cloud-fog': CloudFog, 'cloud-lightning': CloudLightning,
  'cloud-rain': CloudRain, 'cloud-sun': CloudSun, snowflake: Snowflake,
};

export function ForecastStrip({ weather, trip, unit }: { weather: WeatherForecast; trip: TripInput; unit: TempUnit }) {
  const displayTemp = (value: number | null) => value === null ? '–' : Math.round(unit === 'fahrenheit' ? value * 9 / 5 + 32 : value) + '°';
  if (!weather.forecast.length) return <p className="muted">No forecast is available for these dates.</p>;
  const available = forecastForDates(weather, trip).forecast;
  const strip = <section className="weather" aria-label="Destination forecast">
    <div className="weather-heading"><strong>{weather.location_name}</strong><span className="muted">Open-Meteo · °{unit === 'fahrenheit' ? 'F' : 'C'}</span></div>
    <div className="weather-days">
      {(available.length ? available : weather.forecast).map(day => {
        const Icon = weatherIcons[day.weather_icon as keyof typeof weatherIcons] ?? Cloud;
        return <div key={day.date} title={day.weather_description}>
          <span className="muted">{formatDate(day.date)}</span>
          <Icon size={16} aria-label={day.weather_description} />
          <span className="mono">{displayTemp(day.temp_high)} <span className="muted">{displayTemp(day.temp_low)}</span></span>
          <small>{day.precipitation_chance === null ? '–' : `${day.precipitation_chance}% rain`}</small>
        </div>;
      })}
    </div>
  </section>;
  return available.length ? strip : <details>
    <summary>No forecast for these trip dates. Show the current forecast.</summary>{strip}
  </details>;
}
