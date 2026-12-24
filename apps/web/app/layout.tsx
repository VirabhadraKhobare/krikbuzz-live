import './globals.css'; import type {Metadata} from 'next';
export const metadata:Metadata={title:'Krikbuzz Live — Every ball, together',description:'The live cricket match centre with real-time scores, predictions and AI.'};
export default function RootLayout({children}:{children:React.ReactNode}){return <html lang="en"><body>{children}</body></html>}
