import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { handleStock } from "./handler.ts";
Deno.serve((req:Request)=>handleStock(req,false));
