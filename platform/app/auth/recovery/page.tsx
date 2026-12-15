import {Suspense} from 'react';import {RecoveryBridge} from '@/components/auth/RecoveryBridge';
export default function RecoveryPage(){return <Suspense fallback={<main className="shell"><p>再設定リンクを確認しています…</p></main>}><RecoveryBridge/></Suspense>}
