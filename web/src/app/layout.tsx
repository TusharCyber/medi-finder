import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'MediFind Reminder — Clinical & Hospital Portal',
  description:
    'Hospital-scoped prescription builder, teleconsult regulatory guardrails, adherence monitoring, and AI verification admin console.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased bg-[#f2f6f7] text-slate-900">
        {children}
      </body>
    </html>
  );
}
