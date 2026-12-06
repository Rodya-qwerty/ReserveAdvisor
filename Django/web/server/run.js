const {handle} = require('./assistant');
const [snapshot,input] = JSON.parse(require('fs').readFileSync(0,'utf8'));
handle(snapshot,input,{status:{generative:false,provider:'local'}})
.then(x=>console.log(JSON.stringify(x))).catch(e=>console.log(JSON.stringify({error:e.message})));
