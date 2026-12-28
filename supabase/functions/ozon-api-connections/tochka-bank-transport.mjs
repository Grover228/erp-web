// Scope the additional trust roots strictly to the two official acquiring read endpoints.
export function createBankTransport(certs,createClient,fetcher){
 let client=null;
 const check=(url,init)=>{
  const u=new URL(url);
  if(u.origin!=="https://enter.tochka.com"||u.username||u.password||u.hash||init?.method!=="GET"||init?.redirect!=="error")throw Error("invalid_bank_transport");
  if(u.pathname==="/uapi/open-banking/v1.0/customers"&&u.search==="")return;
  if(u.pathname==="/uapi/acquiring/v1.0/retailers"&&[...u.searchParams.keys()].length===1&&/^[A-Za-z0-9]{9}$/.test(u.searchParams.get("customerCode")||""))return;
  throw Error("invalid_bank_transport");
 };
 return {
  fetch:async(url,init)=>{check(url,init);if(!client)client=createClient({caCerts:certs});return await fetcher(url,{...init,client})},
  close:()=>{try{client?.close()}catch{}client=null}
 };
}
