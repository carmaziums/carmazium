import { UsersService } from './users.service';
describe('Existing account preference clients',()=>{
 it('accepts old whole-object notification saves without rewriting business layouts',async()=>{
  const existing={id:'user-1',passwordHash:'never-return',preferences:{businessDashboardLayouts:{business:{revision:3}},theme:'light'}};
  let sqlPatch:any;
  const prisma:any={user:{findUnique:jest.fn(async()=>existing),update:jest.fn(async()=>existing),findUniqueOrThrow:jest.fn(async()=>({...existing,preferences:{...existing.preferences,...sqlPatch}}))},$executeRaw:jest.fn(async(_sql:any,patch:string)=>{sqlPatch=JSON.parse(patch);return 1}),$transaction:jest.fn(async(fn:any)=>fn(prisma))};
  const service=new UsersService(prisma,{} as any,{get:()=>undefined} as any);
  const result=await service.updateProfile('user-1',{preferences:{businessDashboardLayouts:{business:{revision:1}},notifications:{email:false}}});
  expect(sqlPatch).toEqual({notifications:{email:false}});
  expect(result.preferences).toMatchObject({businessDashboardLayouts:{business:{revision:3}},notifications:{email:false},theme:'light'});
  expect(result).not.toHaveProperty('passwordHash');
 });
});
