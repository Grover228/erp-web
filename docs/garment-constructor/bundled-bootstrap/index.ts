// TEMPORARY PACKAGE ONLY. Stage outside Git with private bundle.transport.json.
// Upload after approval to the new garment-constructor-readonly slot, then immediately replace it
// with supabase/functions/garment-constructor-readonly/index.ts after verified installation.
import {createClient} from "npm:@supabase/supabase-js@2";
import transport from "./bundle.transport.json" with {type:"json"};
import {createBootstrapHandler} from "./bootstrapCore.mjs";
Deno.serve(createBootstrapHandler({projectUrl:Deno.env.get("SUPABASE_URL"),serviceKey:Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),createClient,transport}));
