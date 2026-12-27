import { SEASONAL_THEME_KEY, SEASONS } from './seasons';

/**
 * Runs in the page's head, before anything is drawn: without it a dark page
 * shows light until its code has loaded, which takes seconds on a slow phone.
 * Same rule as `parseThemePreference`: anything but a stored "light" is dark.
 */
export const THEME_STORAGE_KEY = 'wikidex-theme';

const THEME = `var t='dark';try{if(localStorage.getItem('${THEME_STORAGE_KEY}')==='light')t='light'}catch(e){}d.classList.toggle('dark',t==='dark');d.style.colorScheme=t;`;

/**
 * The page makes room for the season's lights (`data-season`, see `seasonal-decorations.tsx`).
 * Set here too, or everything moves down when they appear. Same rule as `activeSeason`.
 */
const SEASON = `var n=new Date(),o=(n.getMonth()+1)*100+n.getDate(),off=false;try{off=localStorage.getItem('${SEASONAL_THEME_KEY}')==='off'}catch(e){}${SEASONS.map(
  ({ id, window: { start, end } }) => {
    const from = start.month * 100 + start.day;
    const to = end.month * 100 + end.day;
    return `if(!off&&!d.dataset.season&&(o>=${from}${from <= to ? '&&' : '||'}o<=${to}))d.dataset.season='${id}';`;
  },
).join('')}`;

export const THEME_SCRIPT = `(function(){var d=document.documentElement;${THEME}${SEASON}})()`;
