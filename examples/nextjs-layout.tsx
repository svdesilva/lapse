// app/layout.tsx in a Next.js app: load the snippet once and identify the signed-in user.
import Script from "next/script";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Script src={`${process.env.NEXT_PUBLIC_LAPSE_HOST}/lapse.js`} data-key={process.env.NEXT_PUBLIC_LAPSE_KEY} strategy="afterInteractive" />
      </body>
    </html>
  );
}

// Anywhere you know the user (for example a client component after auth resolves):
//   window.lapse = window.lapse || [];
//   window.lapse.push(["identify", user.id, { account: user.orgId, plan: user.plan }]);
