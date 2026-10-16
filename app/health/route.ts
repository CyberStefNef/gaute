export const dynamic='force-dynamic';
export function GET(){return Response.json({ok:true,storage:'cloud-sqlite',hosted:true},{headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}});}
