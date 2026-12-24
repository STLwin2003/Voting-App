export interface AdminAccount { id:string; name:string; rollNumber:string; status:"ACTIVE"|"SUSPENDED"; createdAt:string; updatedAt:string }
export interface AdminAccountPage { administrators:AdminAccount[]; pagination:{page:number;pageSize:number;total:number;totalPages:number} }
