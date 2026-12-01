export function limitRequests(max, windowMs) {
  const buckets = new Map();
  return (req,res,next) => {
    const now=Date.now();
    for (const [key,value] of buckets) if (value.until<=now) buckets.delete(key);
    const key=req.ip; let bucket=buckets.get(key);
    if (!bucket) { bucket={count:0,until:now+windowMs}; buckets.set(key,bucket); }
    if (++bucket.count>max) { res.set('Retry-After',String(Math.ceil((bucket.until-now)/1000))); return res.status(429).json({ok:false,message:'Demasiados intentos. Intenta más tarde.'}); }
    next();
  };
}
