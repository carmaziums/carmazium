const {test} = require('node:test');
const assert = require('node:assert/strict');
const {verifyIsolation} = require('./synthetic-auth-docker-isolation.cjs');
const name = 'cm-auth-qa-123-1';
function fixture() {
  const network = {Name:name, Id:'network-id', Driver:'bridge', Internal:true, EnableIPv6:false,
    Options:{'com.docker.network.bridge.host_binding_ipv4':'127.0.0.1'}, Containers:{a:{},b:{},c:{}}};
  const containers = ['auth','kong','db'].map((role,i)=>({
    Id:['a','b','c'][i], Name:'/supabase_'+role+'_isolated', State:{Running:true},
    HostConfig:{Privileged:false,NetworkMode:name,PidMode:'',IpcMode:'private',CapAdd:null,Devices:[]},
    Mounts:[],NetworkSettings:{Networks:{[name]:{NetworkID:network.Id}},
      Ports:role==='auth'?{}:role==='kong'?{'8000/tcp':[{HostIp:'127.0.0.1',HostPort:'54321'}]}:
      {'5432/tcp':[{HostIp:'127.0.0.1',HostPort:'54322'}]}}
  }));
  return {network,containers};
}
test('accepts the exact three-role internal loopback fixture',()=>{
  const {network,containers}=fixture();
  assert.deepEqual(verifyIsolation(network,containers,name),
    {internalNetwork:true,loopbackOnly:true,containers:3,boundPorts:2});
});
const cases = [
 ['external network',f=>f.network.Internal=false],
 ['IPv6 enabled',f=>f.network.EnableIPv6=true],
 ['public default binding',f=>f.network.Options['com.docker.network.bridge.host_binding_ipv4']='0.0.0.0'],
 ['unowned network name',f=>f.network.Name='other'],
 ['unowned attached container',f=>f.network.Containers.d={}],
 ['missing container',f=>f.containers.pop()],
 ['duplicate role',f=>f.containers[0].Name='/supabase_kong_qa'],
 ['unhealthy stopped process',f=>f.containers[0].State.Running=false],
 ['privileged process',f=>f.containers[0].HostConfig.Privileged=true],
 ['host network',f=>f.containers[0].HostConfig.NetworkMode='host'],
 ['host pid namespace',f=>f.containers[0].HostConfig.PidMode='host'],
 ['extra capabilities',f=>f.containers[0].HostConfig.CapAdd=['NET_ADMIN']],
 ['Docker socket mount',f=>f.containers[0].Mounts=[{Source:'/var/run/docker.sock'}]],
 ['secondary external network',f=>f.containers[0].NetworkSettings.Networks.bridge={NetworkID:'external'}],
 ['wrong network identity',f=>f.containers[0].NetworkSettings.Networks[name].NetworkID='external'],
 ['public actual binding',f=>f.containers[1].NetworkSettings.Ports['8000/tcp'][0].HostIp='0.0.0.0'],
 ['IPv6 actual binding',f=>f.containers[1].NetworkSettings.Ports['8000/tcp'][0].HostIp='::'],
 ['extra published port',f=>f.containers[1].NetworkSettings.Ports['8001/tcp']=[{HostIp:'127.0.0.1',HostPort:'8001'}]],
 ['missing API port',f=>f.containers[1].NetworkSettings.Ports={}],
 ['swapped role port',f=>{f.containers[1].NetworkSettings.Ports['8000/tcp'][0].HostPort='54322';f.containers[2].NetworkSettings.Ports['5432/tcp'][0].HostPort='54321';}],
 ['unexpected multiple bindings',f=>f.containers[1].NetworkSettings.Ports['8000/tcp'].push({HostIp:'127.0.0.1',HostPort:'54321'})]
];
for (const [label,mutate] of cases) test('rejects '+label,()=>{
  const f=fixture();mutate(f);assert.throws(()=>verifyIsolation(f.network,f.containers,name));
});
