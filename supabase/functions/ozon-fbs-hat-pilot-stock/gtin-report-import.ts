import * as XLSX from "npm:xlsx@0.18.5";
import {parseGtinReportRows} from "../ozon-fbs-stock-auto/gtin-report.mjs";
export async function parseOfficialGtinWorkbook(encoded:unknown){
 if(typeof encoded!=="string"||encoded.length<100||encoded.length>400000||!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))throw Error("Некорректный XLSX отчёт.");
 let bytes:Uint8Array;try{bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));}catch{throw Error("Некорректный XLSX отчёт.");}
 if(bytes.length<100||bytes.length>300000||bytes[0]!==80||bytes[1]!==75||bytes[2]!==3||bytes[3]!==4)throw Error("Нужен официальный XLSX отчёт.");
 // The exact downloaded bytes are hashed server-side, not trusted from the client.
 const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))).map(b=>b.toString(16).padStart(2,"0")).join("");
 let rows;try{
  const book=XLSX.read(bytes,{type:"array",sheetRows:1003,bookVBA:false,cellFormula:false,cellHTML:false});
  if(book.SheetNames.length!==1)throw Error("sheet_count");
  rows=parseGtinReportRows(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,raw:true,defval:null,blankrows:false}));
 }catch{throw Error("Структура официального отчёта GTIN не подтверждена.");}
 return {sha,rows};
}
