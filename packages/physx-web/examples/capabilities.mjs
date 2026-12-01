import { discoverBackends, getCapabilities } from "physx-web";

console.log(JSON.stringify({
  backends: await discoverBackends(),
  milestones: getCapabilities().milestones,
}, null, 2));
