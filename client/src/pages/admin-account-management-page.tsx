import { AdminLayout } from "../components/admin/AdminLayout";
import { ConfirmDialog, DataTable, EmptyState, ErrorState, FormDrawer, LoadingState, StatusBadge } from "../components/admin/AdminControls";
import "./admin-account-management-page.css";
import{useEffect,useState}from"react";import type{FormEvent}from"react";import{Navigate}from"react-router";import{getAccessToken,getAuthenticatedUser}from"../services/auth";import{listAdmins,resetAdminPassword,saveAdmin,setAdminStatus}from"../services/admin-accounts";import type{AdminAccount}from"../types/admin-accounts";
const err=(e:unknown)=>e instanceof Error?e.message:"Request failed";
export function AdminAccountManagementPage(){const u=getAuthenticatedUser();if(!getAccessToken()||!u)return <Navigate replace to="/login"/>;if(u.role!=="SUPER_ADMIN")return <Navigate replace to="/"/>;return <Content/>;}
function Content(){const[rows,setRows]=useState<AdminAccount[]>([]),[page,setPage]=useState(1),[pages,setPages]=useState(0),[search,setSearch]=useState(""),[input,setInput]=useState(""),[status,setStatus]=useState<"all"|"ACTIVE"|"SUSPENDED">("all"),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[mode,setMode]=useState<"create"|"edit"|"reset"|null>(null),[selected,setSelected]=useState<AdminAccount>(),[confirmToggle,setConfirmToggle]=useState<AdminAccount|null>(null),[name,setName]=useState(""),[roll,setRoll]=useState(""),[password,setPassword]=useState(""),[confirm,setConfirm]=useState(""),[reload,setReload]=useState(0);
 useEffect(()=>{let on=true;void listAdmins({page,search,status}).then(x=>{if(on){setRows(x.administrators);setPages(x.pagination.totalPages);setError("");}}).catch(e=>on&&setError(err(e))).finally(()=>on&&setLoading(false));return()=>{on=false;};},[page,search,status,reload]);
 function start(m:"create"|"edit"|"reset",a?:AdminAccount){setMode(m);setSelected(a);setName(a?.name??"");setRoll(a?.rollNumber??"");setPassword("");setConfirm("");setNotice("");setError("");}
 async function submit(e:FormEvent){e.preventDefault();if(password.length<12){setError("Password must be at least 12 characters.");return;}if(password!==confirm){setError("Passwords do not match.");return;}setBusy(true);setError("");try{if(mode==="reset"&&selected)await resetAdminPassword(selected.id,password);else await saveAdmin({name,roll_number:roll,...(mode==="create"?{password}:{})},selected?.id);setNotice(mode==="reset"?"Password reset; refresh sessions were revoked.":mode==="edit"?"Administrator updated.":"Administrator created.");setMode(null);setPassword("");setConfirm("");setReload(n=>n+1);}catch(e){setError(err(e));}finally{setBusy(false);}}
 async function executeToggle(a:AdminAccount){const next=a.status==="ACTIVE"?"SUSPENDED":"ACTIVE";setConfirmToggle(null);setBusy(true);setError("");try{await setAdminStatus(a.id,next);setNotice(`Administrator ${next.toLowerCase()}.`);setReload(n=>n+1);}catch(e){setError(err(e));}finally{setBusy(false);}}
 return <AdminLayout title="Administrators">
   <div className="cc-page-heading">
     <div><p className="cc-eyebrow">University administration</p><h1>Administrator Accounts</h1>
       <p>Manage administrator account details and status.</p></div>
     <button className="cc-primary" disabled={busy} onClick={()=>start("create")} type="button">Add administrator</button>
   </div>
   <section className="cc-content-card cc-admin-accounts" aria-label="Administrator accounts">
     <div className="cc-list-toolbar"><div><h2>Administrators</h2>
       <p>{pages > 0 ? `Page ${page} of ${pages}` : "Account directory"}</p></div></div>
     <div className="cc-accounts-filters">
       <form className="cc-search" role="search" onSubmit={e=>{e.preventDefault();setPage(1);setSearch(input.trim());setLoading(true);setReload(n=>n+1);}}>
         <label className="visually-hidden" htmlFor="admin-search">Search administrators</label>
         <input id="admin-search" value={input} onChange={e=>setInput(e.target.value)} placeholder="Search name or roll number"/>
         <button className="cc-secondary" disabled={busy} type="submit">Search</button>
       </form>
       <label>Status<select disabled={busy} value={status} onChange={e=>{setStatus(e.target.value as typeof status);setPage(1);setLoading(true);}}>
         <option value="all">All</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option>
       </select></label>
     </div>
     {error && !mode && <ErrorState>{error}</ErrorState>}
     {notice && <p className="cc-feedback" role="status">{notice}</p>}
     {loading ? <LoadingState>Loading administrators…</LoadingState>
       : error && rows.length === 0 ? <EmptyState>Administrator list unavailable.</EmptyState>
       : rows.length === 0 ? <EmptyState>No administrators found.</EmptyState>
       : <>
         <div className="cc-accounts-desktop"><DataTable label="Administrators">
           <thead><tr><th scope="col">Name</th><th scope="col">Roll number</th><th scope="col">Status</th><th scope="col">Created</th><th scope="col">Actions</th></tr></thead>
           <tbody>{rows.map(a=><tr key={a.id}><td><strong>{a.name}</strong></td><td>{a.rollNumber}</td>
             <td><StatusBadge status={a.status}/></td><td>{new Date(a.createdAt).toLocaleString()}</td>
             <td>{accountActions(a)}</td></tr>)}</tbody>
         </DataTable></div>
         <div className="cc-accounts-mobile">{rows.map(a=><article className="cc-major-card" key={a.id}>
           <div className="cc-card-top"><span className="cc-code">{a.rollNumber}</span><StatusBadge status={a.status}/></div>
           <h3>{a.name}</h3><p>Created {new Date(a.createdAt).toLocaleString()}</p>{accountActions(a)}
         </article>)}</div>
       </>}
     <footer className="cc-pagination"><span>Page {pages===0?0:page} of {pages}</span><div>
       <button className="cc-secondary" disabled={page<=1||loading||busy} onClick={()=>{setLoading(true);setPage(n=>n-1);}} type="button">Previous</button>
       <button className="cc-secondary" disabled={page>=pages||loading||busy} onClick={()=>{setLoading(true);setPage(n=>n+1);}} type="button">Next</button>
     </div></footer>
   </section>
   {mode && <FormDrawer title={mode==="create"?"Create administrator":mode==="edit"?"Edit administrator":"Reset password"}
     onClose={()=>{if(!busy)setMode(null);}}>
     {error && <ErrorState>{error}</ErrorState>}
     <form className="cc-form" onSubmit={submit}>
       {mode!=="reset" && <><label>Name<input required maxLength={255} value={name} onChange={e=>setName(e.target.value)}/></label>
         <label>Roll number<input required maxLength={100} value={roll} onChange={e=>setRoll(e.target.value)}/></label></>}
       {mode!=="edit" && <><label>{mode==="reset"?"New password":"Initial password"}<input required minLength={12} maxLength={128} type="password" autoComplete="new-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
         <label>Confirm password<input required type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/></label></>}
       <div className="cc-dialog-actions"><button className="cc-secondary" disabled={busy} type="button" onClick={()=>setMode(null)}>Cancel</button>
         <button className="cc-primary" disabled={busy} type="submit">{busy?"Saving…":"Save"}</button></div>
     </form>
   </FormDrawer>}
   {confirmToggle && <ConfirmDialog title={confirmToggle.status==="ACTIVE"?"Deactivate administrator":"Activate administrator"} onCancel={()=>setConfirmToggle(null)} onConfirm={()=>void executeToggle(confirmToggle)}>
     {confirmToggle.status==="ACTIVE"?"Deactivate":"Activate"} {confirmToggle.name}? {confirmToggle.status==="ACTIVE"?"Their refresh sessions will be revoked; existing access tokens may remain valid until expiry.":"They will be able to sign in again."}
   </ConfirmDialog>}
 </AdminLayout>;

 function accountActions(a:AdminAccount) {
   return <div className="cc-account-actions">
     <button className="cc-text-button" disabled={busy} onClick={()=>start("edit",a)} type="button">Edit</button>
     <button className="cc-text-button" disabled={busy} onClick={()=>start("reset",a)} type="button">Reset password</button>
     <button className="cc-text-button" disabled={busy} onClick={()=>setConfirmToggle(a)} type="button">{a.status==="ACTIVE"?"Deactivate":"Activate"}</button>
   </div>;
 }
}
