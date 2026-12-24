import {createClient} from '@supabase/supabase-js';
const status=document.querySelector('#result'),steps=document.querySelector('#steps');
function log(s){const li=document.createElement('li');li.textContent=s;steps.append(li)}
function check(res,label){if(res.error)throw Error(label+': '+res.error.message);return res.data}
const nonce="mq09lwnny1cen0854soz96z0pxbdoaminnd785aikge";
async function run(){
 if(location.hash.slice(1)!==nonce){status.textContent='Нет доступа к этому тесту';return}
 if(sessionStorage.getItem('ss-qa-'+nonce)){status.textContent='Тест уже выполнен в этом браузере';return}
 const c=createClient("https://b90c67a9264dea448e7e4d1d937a657f.supa.tatnet.cloud","sb_publishable_E3Qxs6boqz8bCkfmPBcEwcwykudG",{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false,storageKey:'ss-customer-qa-v1'}});
 const uid=crypto.randomUUID().replaceAll('-',''),email='qa-streetstream-'+uid.slice(0,16)+'@example.com',password=crypto.randomUUID()+'!Z7';
 log('Использую вымышленную почту: '+email);
 const signup=check(await c.auth.signUp({email,password}),'Регистрация');if(!signup.session||!signup.user?.id)throw Error('Ожидается подтверждение почты, вход не выполнен.');const userId=signup.user.id;log('Пользователь зарегистрирован');
 check(await c.from('customer_profiles').upsert({user_id:userId,display_name:'ТЕСТ '+uid.slice(0,8)}),'Запись профиля');log('Профиль сохранён');
 check(await c.from('customer_carts').upsert({user_id:userId,items:{'hat-58':1}}),'Запись корзины');log('Корзина сохранена');
 check(await c.auth.signOut(),'Выход');const login=check(await c.auth.signInWithPassword({email,password}),'Повторный вход');if(login.user?.id!==userId)throw Error('Повторный вход вернул другой профиль.');log('Повторный вход выполнен');
 const profile=check(await c.from('customer_profiles').select('display_name').eq('user_id',userId).single(),'Чтение профиля');
 const cart=check(await c.from('customer_carts').select('items').eq('user_id',userId).single(),'Чтение корзины');
 const orders=check(await c.from('customer_orders').select('id'),'Чтение истории');
 if(profile.display_name!=='ТЕСТ '+uid.slice(0,8)||cart.items['hat-58']!==1||orders.length!==0)throw Error('Данные не совпадают');log('Профиль, одна шапка в корзине и пустая история подтверждены');
 check(await c.auth.signOut(),'Завершение теста');sessionStorage.setItem('ss-qa-'+nonce,'done');status.textContent='Все проверки прошли!';
}
run().catch(e=>{status.textContent='Тест не прошёл';log(e.message||String(e))});