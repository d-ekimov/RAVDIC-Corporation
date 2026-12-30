// Isolated review: exact BFF input, never log or persist the password/CAPTCHA.
const csrf=/^[A-Za-z0-9_-]{43}$/;
const email=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const keys=['csrf','email','password','captchaToken'];
export function passwordInput(b){
 if(!b||Object.getPrototypeOf(b)!==Object.prototype||Object.keys(b).length!==keys.length||!keys.every(k=>Object.hasOwn(b,k))||typeof b.csrf!=='string'||!csrf.test(b.csrf)||typeof b.email!=='string'||b.email.length>254||!email.test(b.email.trim())||typeof b.password!=='string'||b.password.length<1||Buffer.byteLength(b.password)>1024||typeof b.captchaToken!=='string'||!b.captchaToken||Buffer.byteLength(b.captchaToken)>2048||/\s/.test(b.captchaToken))return null;
 return {email:b.email.trim(),password:b.password,captchaToken:b.captchaToken};
}
export function passwordGrantBody(v){if(!v)throw Error('Invalid credentials');return {email:v.email,password:v.password,gotrue_meta_security:{captcha_token:v.captchaToken}};}
