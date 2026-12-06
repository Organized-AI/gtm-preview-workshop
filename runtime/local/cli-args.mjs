// Reads one command-line option in either form: `--name value` or `--name=value`.
// Returns the fallback when the option is absent, and undefined when `--name` is last with no value.
export const readOption=(args,name,fallback)=>{
 for(let i=0;i<args.length;i++){
  const a=args[i];
  if(a===name)return args[i+1];
  if(a.startsWith(name+'='))return a.slice(name.length+1);
 }
 return fallback;
};
