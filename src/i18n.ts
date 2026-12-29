import messages from '../runtime/messages.json';

const languages = ['en','zh-Hant','ja','ko'] as const;
let index = -1;
export function applyLanguage(lang:string) {
  index = languages.findIndex(code => code === lang);
  document.documentElement.lang = lang;
}
applyLanguage(window.studioLanguage?.initial ?? 'zh-Hans');
export function ui(key:string):string {
  if(index<0 || !Object.prototype.hasOwnProperty.call(messages,key)) return key;
  return (messages as Record<string,string[]>)[key][index] ?? key;
}

export function message(key:string,values:Record<string,string|number|undefined>) {
  return ui(key).replace(/\{(name|count|time)\}/g,(_,field:string)=>String(values[field]??''));
}
