/**
 * Horário de funcionamento com vários períodos por dia (ex.: 08:00–12:00 e 13:00–18:00).
 *
 * Formato salvo em clients.opening_hours (JSONB):
 *   { segunda: { closed: false, periods: [{ open: '08:00', close: '12:00' }, { open: '13:00', close: '18:00' }],
 *                open: '08:00', close: '18:00' }, ... }
 * `open`/`close` ficam como resumo (início do primeiro período, fim do último) para quem ainda lê o formato antigo.
 * Módulo sem dependências de servidor: usado pela API e pela tela.
 */

export const DAY_KEYS = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];

const GOOGLE_TO_DAY = {
  MONDAY: 'segunda',
  TUESDAY: 'terca',
  WEDNESDAY: 'quarta',
  THURSDAY: 'quinta',
  FRIDAY: 'sexta',
  SATURDAY: 'sabado',
  SUNDAY: 'domingo',
};
const DAY_TO_GOOGLE = Object.fromEntries(Object.entries(GOOGLE_TO_DAY).map(([g, d]) => [d, g]));
const GOOGLE_ORDER = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];

const pad = (n) => String(n ?? 0).padStart(2, '0');
const toMinutes = (hhmm) => {
  const [h, m] = String(hhmm || '0:0').split(':').map((x) => parseInt(x, 10) || 0);
  return h * 60 + m;
};

function finishDay(periods, closed) {
  const sorted = [...periods].sort((a, b) => toMinutes(a.open) - toMinutes(b.open));
  const isClosed = closed || sorted.length === 0;
  return {
    closed: isClosed,
    periods: sorted,
    open: sorted[0]?.open || '08:00',
    close: sorted[sorted.length - 1]?.close || '18:00',
  };
}

/** Aceita o formato antigo ({open, close, closed}) ou o novo e devolve sempre o novo, com os 7 dias. */
export function normalizeOpeningHours(raw) {
  let src = raw;
  if (typeof src === 'string') {
    try { src = JSON.parse(src); } catch { src = null; }
  }
  if (!src || typeof src !== 'object') src = {};

  const out = {};
  for (const day of DAY_KEYS) {
    const d = src[day];
    if (!d) {
      out[day] = finishDay([], true);
      continue;
    }
    let periods = Array.isArray(d.periods)
      ? d.periods.filter((p) => p && p.open && p.close).map((p) => ({ open: p.open, close: p.close }))
      : [];
    if (periods.length === 0 && d.open && d.close) periods = [{ open: d.open, close: d.close }];
    out[day] = finishDay(periods, !!d.closed);
  }
  return out;
}

/** regularHours.periods do Google → formato do sistema. Agrupa vários períodos no mesmo dia. */
export function googlePeriodsToHours(periods) {
  const byDay = Object.fromEntries(DAY_KEYS.map((d) => [d, []]));
  for (const p of periods || []) {
    const day = GOOGLE_TO_DAY[p.openDay];
    if (!day) continue;
    // O Google omite campos zerados: openTime {} significa 00:00; closeTime {hours: 24} significa fim do dia
    const open = `${pad(p.openTime?.hours)}:${pad(p.openTime?.minutes)}`;
    const close = `${pad(p.closeTime?.hours ?? 24)}:${pad(p.closeTime?.minutes)}`;
    byDay[day].push({ open, close });
  }
  const out = {};
  for (const day of DAY_KEYS) out[day] = finishDay(byDay[day], false);
  return out;
}

/** Formato do sistema → regularHours.periods do Google. Período que passa da meia-noite fecha no dia seguinte. */
export function hoursToGooglePeriods(hours) {
  const norm = normalizeOpeningHours(hours);
  const periods = [];
  for (const day of DAY_KEYS) {
    const d = norm[day];
    if (d.closed) continue;
    const gDay = DAY_TO_GOOGLE[day];
    for (const p of d.periods) {
      const [oh, om] = p.open.split(':').map((x) => parseInt(x, 10) || 0);
      const [ch, cm] = p.close.split(':').map((x) => parseInt(x, 10) || 0);
      const crossesMidnight = p.close !== '24:00' && toMinutes(p.close) <= toMinutes(p.open);
      const closeDay = crossesMidnight ? GOOGLE_ORDER[(GOOGLE_ORDER.indexOf(gDay) + 1) % 7] : gDay;
      periods.push({
        openDay: gDay,
        openTime: { hours: oh, minutes: om },
        closeDay,
        closeTime: { hours: ch, minutes: cm },
      });
    }
  }
  return periods;
}

/** Compara dois horários ignorando o formato (antigo ou novo). */
export function sameOpeningHours(a, b) {
  const na = normalizeOpeningHours(a);
  const nb = normalizeOpeningHours(b);
  return DAY_KEYS.every((day) => (
    na[day].closed === nb[day].closed
    && JSON.stringify(na[day].closed ? [] : na[day].periods) === JSON.stringify(nb[day].closed ? [] : nb[day].periods)
  ));
}

/** Confere se nenhum período de um dia se sobrepõe a outro. Devolve a lista de problemas (vazia = ok). */
export function validateOpeningHours(hours) {
  const norm = normalizeOpeningHours(hours);
  const problems = [];
  for (const day of DAY_KEYS) {
    const d = norm[day];
    if (d.closed) continue;
    for (let i = 1; i < d.periods.length; i++) {
      if (toMinutes(d.periods[i].open) < toMinutes(d.periods[i - 1].close)) {
        problems.push(`${day}: ${d.periods[i - 1].open}–${d.periods[i - 1].close} se sobrepõe a ${d.periods[i].open}–${d.periods[i].close}`);
      }
    }
  }
  return problems;
}
