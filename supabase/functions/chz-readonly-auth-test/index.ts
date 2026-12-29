import primary from './primary-route.ts';
import diagnostic from './diagnostic-route.ts';
// Route only an exact query selector; each unchanged handler retains its own method/auth/action checks.
Deno.serve((req: Request) => { const q = new URL(req.url).searchParams; if (!q.has('diagnostic')) return primary(req); return q.getAll('diagnostic').length === 1 && q.get('diagnostic') === 'legacy-auth-test' ? diagnostic(req) : new Response(JSON.stringify({error:'invalid_diagnostic_route'}),{status:400,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}); });
