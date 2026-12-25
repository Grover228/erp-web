export const MAX_BUNDLE_BYTES = 4 * 1024 * 1024;
export const VERIFIED_BUNDLE_SHA256 = "a887a60ea6f50fac7f050de0a45151d1fadf58061db1414b808f2ec74f2f9be7";
export async function verifyBundleBytes(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256",bytes);
  const actual = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  if(actual!==VERIFIED_BUNDLE_SHA256) throw Error("Файл не совпадает с проверенной версией V1.");
  return validateBundle(JSON.parse(new TextDecoder().decode(bytes)));
}
export const HEIGHTS = ["110","116","122"];
export function hasConstructorAccess(employee) {
  return employee?.app_role === "admin" && employee?.is_active === true;
}
const finite = n => typeof n === "number" && Number.isFinite(n);
const point = p => Array.isArray(p) && p.length===2 && p.every(n=>finite(n)&&Math.abs(n)<500);
const line = p => Array.isArray(p) && p.length>=3 && p.length<=2000 && p.every(point);
const png = s => typeof s === "string" && s.length<650000 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(s);
export function validateBundle(b) {
  if(!b||b.schema!=="streetstream-constructor-v1"||b.version!=="122-v1"||!b.patterns||!b.model||!b.layouts) throw Error("Неподдерживаемая версия файла конструктора.");
  for(const h of HEIGHTS){
    const p=b.patterns[h];
    if(!p||![p.chest,p.length].every(n=>finite(n)&&n>0&&n<250)) throw Error("Некорректные мерки лекала.");
    for(const key of ["front","back","sleeve"]) if(!p[key]||!line(p[key].seam)||!line(p[key].cut)) throw Error("Некорректные контуры лекала.");
  }
  if(!Array.isArray(b.model.meshes)||b.model.meshes.length!==5) throw Error("Модель не содержит ожидаемые детали и манекен.");
  for(const m of b.model.meshes){
    if(!Array.isArray(m.v)||m.v.length<9||m.v.length%3||m.v.length>195000||!m.v.every(n=>finite(n)&&Math.abs(n)<300)||!Array.isArray(m.n)||m.n.length!==m.v.length||!m.n.every(n=>finite(n)&&Math.abs(n)<=1.01)||!Array.isArray(m.f)||m.f.length<3||m.f.length%3||m.f.length>600000||!m.f.every(i=>Number.isInteger(i)&&i>=0&&i<m.v.length/3)||!Array.isArray(m.color)||m.color.length!==3||!m.color.every(n=>finite(n)&&n>=0&&n<=1)) throw Error("Повреждённая 3D-сетка.");
  }
  if(!png(b.layouts.drafts)||!png(b.layouts.wide122)) throw Error("Отсутствует схема раскладки.");
  return b;
}
