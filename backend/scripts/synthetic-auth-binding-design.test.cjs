const {test} = require('node:test');
const assert = require('node:assert/strict');
const {checkBinding} = require('./synthetic-auth-binding-design.cjs');
const make = () => ({
  candidate:'e69f14586d0c732ecb637befaa0c183d9c15e83c',
  appOrigin:'http://127.0.0.1:54321', hostOrigin:'http://127.0.0.1:54321',
  tokenIssuer:'http://127.0.0.1:54321/auth/v1',
  marketplaceDbTarget:'postgresql://127.0.0.1:5432/carmazium_trade_native_normal_app_qa_synthetic',
  authDbPort:54322,backendPort:3110,syntheticOnly:true,productionSecretsPresent:false,paymentEnabled:false,publicIngress:false,
  identities:['CUSTOMER','PROVIDER','STAFF'].map((kind,i)=>{
    const email='qa-'+i+'@example.invalid', id='00000000-0000-4000-8000-00000000000'+i;
    return {kind,projectedKind:kind,email,databaseEmail:email,issuerId:id,databaseId:id};
  })
});
test('consistent synthetic metadata is not authentication or authorization',()=>assert.deepEqual(checkBinding(make()),{metadataConsistent:true,authVerified:false,dispatchAuthorized:false}));
for (const [name,mutate] of Object.entries({
  'foreign issuer':p=>p.tokenIssuer='https://example.com/auth/v1',
  'host and app mismatch':p=>p.hostOrigin='http://127.0.0.1:54323',
  'unsafe app origin':p=>p.appOrigin='http://0.0.0.0:54321',
  'wrong database':p=>p.marketplaceDbTarget='postgresql://127.0.0.1:5432/postgres',
  'colliding auth db':p=>p.authDbPort=5432,
  'incorrect backend port':p=>p.backendPort=54321,
  'real identity mode':p=>p.syntheticOnly=false,
  'secrets present':p=>p.productionSecretsPresent=true,
  'payments on':p=>p.paymentEnabled=true,
  'public ingress':p=>p.publicIngress=true,
  'uuid mismatch':p=>p.identities[0].databaseId=p.identities[1].issuerId,
  'email mismatch':p=>p.identities[0].databaseEmail=p.identities[1].email,
  'role mismatch':p=>p.identities[0].projectedKind='PROVIDER',
  'duplicate UUID':p=>p.identities[1].issuerId=p.identities[1].databaseId=p.identities[0].issuerId,
  'duplicate role':p=>p.identities[1].kind=p.identities[1].projectedKind='CUSTOMER',
  'external email':p=>p.identities[0].email=p.identities[0].databaseEmail='person@example.com',
  'missing candidate SHA':p=>p.candidate='main'
})) test('reject '+name,()=>{const p=make();mutate(p);assert.throws(()=>checkBinding(p));});
