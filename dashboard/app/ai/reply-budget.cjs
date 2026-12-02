'use strict';
class ReplyBudget{
 constructor(enabled=true,retryLimit=0){this.enabled=enabled;this.retryLimit=retryLimit;this.retries=0;this.expressionRetries=0;this.counts={preparation:0,generation:0,tools:0,render:0,review:0};}
 get expression(){return this.counts.generation+this.counts.review-this.expressionRetries;}
 get total(){return Object.values(this.counts).reduce((a,b)=>a+b,0);}
 canReview(){return !this.enabled||(this.expression<3&&this.total-this.retries<8);}
 canGenerate(){return !this.enabled||(this.expression<2&&this.total-this.retries<7);}
 canTake(phase,retry=false){return phase in this.counts&&(retry?this.retries<this.retryLimit&&this.total<8+this.retryLimit:!this.enabled||(this.total-this.retries<8&&(['generation','review'].includes(phase)?this.expression<3:this.total-this.retries-this.expression<5)));}
 take(phase,retry=false){
  if(!(phase in this.counts))throw Error('invalid_request_phase');
  const expression=['generation','review'].includes(phase);
  if(!this.canTake(phase,retry))throw Object.assign(new Error('reply_budget_exhausted'),{code:'response_invalid',diagnostic:{qualityFailure:'budget'}});
  if(retry){this.retries++;if(expression)this.expressionRetries++;}
  this.counts[phase]++;
 }
 snapshot(){return {...this.counts,total:this.total,expression:this.expression,...this.retryLimit?{transportRetries:this.retries,retryLimit:this.retryLimit}:{}};}
}
module.exports={ReplyBudget};
