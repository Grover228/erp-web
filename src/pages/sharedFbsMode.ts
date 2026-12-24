import {supabase} from "../supabase";
export async function getSharedFbsMode(){
 const mode=await supabase.from("shared_fbs_mode").select("mode,enabled").eq("seller","2755428").maybeSingle();
 if(mode.error)throw mode.error;
 if(mode.data?.mode!=="shared")return {shared:false,enabledArticles:new Set<string>()};
 const catalog=await supabase.from("shared_fbs_catalog").select("article",{count:"exact"}).eq("seller","2755428").eq("enabled",true);
 if(catalog.error||catalog.count!==catalog.data?.length)throw Error("Не удалось загрузить каналы продаж");
 return {shared:true,enabledArticles:new Set<string>((catalog.data||[]).map(x=>String(x.article).trim().toLowerCase()))};
}
