import type { TripInput, TripParameters, WeatherForecast } from './model';

export function forecastForDates(weather: WeatherForecast, { start_date, end_date }: Pick<TripInput, 'start_date' | 'end_date'>): WeatherForecast {
  return {
    ...weather,
    forecast: weather.forecast.filter(day => (!start_date || day.date >= start_date) && (!end_date || day.date <= end_date)),
  };
}

export function suggestedClimate(forecast: WeatherForecast): TripParameters['climate'] | null {
  const temperatures = forecast.forecast.flatMap(({ temp_high, temp_low }) =>
    temp_high === null || temp_low === null ? [] : [(temp_high + temp_low) / 2]);
  if (!temperatures.length) return null;
  const average = temperatures.reduce((sum, temp) => sum + temp, 0) / temperatures.length;
  return average > 20 ? 'warm' : average < 10 ? 'cold' : 'variable';
}
