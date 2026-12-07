function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDays(year: number, month: number, day: number, offset: number): string {
  const date = new Date(Date.UTC(year, month - 1, day + offset, 12));
  return dateKey(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}

function easterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return dateKey(year, month, day);
}

function rioDeJaneiroHolidays(year: number): Set<string> {
  const easter = easterSunday(year);
  const [easterYear, easterMonth, easterDay] = easter.split('-').map(Number);
  return new Set([
    dateKey(year, 1, 1),
    dateKey(year, 1, 20),
    addDays(easterYear, easterMonth, easterDay, -47),
    addDays(easterYear, easterMonth, easterDay, -2),
    dateKey(year, 4, 21),
    dateKey(year, 4, 23),
    dateKey(year, 5, 1),
    addDays(easterYear, easterMonth, easterDay, 60),
    dateKey(year, 9, 7),
    dateKey(year, 10, 12),
    dateKey(year, 11, 2),
    dateKey(year, 11, 15),
    dateKey(year, 11, 20),
    dateKey(year, 12, 25),
  ]);
}

export function nthRioBusinessDay(year: number, month: number, ordinal: number): string {
  if (
    !Number.isInteger(year) ||
    year < 1900 ||
    year > 9999 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(ordinal) ||
    ordinal < 1 ||
    ordinal > 23
  ) {
    throw new RangeError('Ano, mês ou número do dia útil inválido.');
  }

  const holidays = rioDeJaneiroHolidays(year);
  let businessDays = 0;
  const lastDay = new Date(Date.UTC(year, month, 0, 12)).getUTCDate();
  for (let day = 1; day <= lastDay; day += 1) {
    const weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
    const candidate = dateKey(year, month, day);
    if (weekday === 0 || weekday === 6 || holidays.has(candidate)) continue;
    businessDays += 1;
    if (businessDays === ordinal) return candidate;
  }
  throw new Error('Não foi possível calcular o dia útil solicitado.');
}
