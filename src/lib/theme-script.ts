/**
 * Runs in the page's head, before anything is drawn: without it a dark page
 * shows light until its code has loaded, which takes seconds on a slow phone.
 * Same rule as `parseThemePreference`: anything but a stored "light" is dark.
 */
export const THEME_STORAGE_KEY = 'wikidex-theme';

export const THEME_SCRIPT = `(function(){var t='dark';try{if(localStorage.getItem('${THEME_STORAGE_KEY}')==='light')t='light'}catch(e){}var d=document.documentElement;d.classList.toggle('dark',t==='dark');d.style.colorScheme=t})()`;
