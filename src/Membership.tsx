import { ui } from "./i18n";
import {useEffect,useState} from 'react';
import type {BillingState} from './AccountGate';
export default function Membership(){
 const [billing,setBilling]=useState<BillingState>();const [email,setEmail]=useState('');const [busy,setBusy]=useState(false);
 async function refresh(){setBusy(true);setBilling(undefined);try{const r=await window.astereveAccount.action('billing');setBilling(r.billing||{status:'unavailable',message:r.error||'暂时无法读取会员信息'});setEmail(r.state?.email||'')}catch{setBilling({status:'unavailable',message:'暂时无法读取会员信息'})}finally{setBusy(false)}}
 useEffect(()=>{void refresh()},[]);
 return <div className="membership-info"><p>{email}</p><div role="status">{!billing?'正在读取会员信息…':billing.status==='ready'?<><p>{billing.vipUntil&&Date.parse(billing.vipUntil)>Date.now()?`VIP 有效至 ${new Date(billing.vipUntil).toLocaleDateString('zh-CN')}`:'未开通 VIP'}</p><p>共享余额：{billing.balance} {billing.unit}</p><p>处理中预占：{billing.held} {billing.unit}</p><p>{billing.period}</p></>:<p>{billing.message}</p>}</div><button className="cancel-button" disabled={busy} onClick={()=>void refresh()}>{ui("刷新")}</button> <button className="save-button" onClick={()=>void window.astereveAccount.action('membership')}>账号中心 / 购买</button><p>本地功能与自备 API 不扣共享积分。</p></div>
}
