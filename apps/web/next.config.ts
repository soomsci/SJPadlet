import type { NextConfig } from 'next';
const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  async headers() { return [{ source: '/:path*', headers: [
    {key:'Referrer-Policy',value:'no-referrer'},
    {key:'X-Content-Type-Options',value:'nosniff'},
    {key:'X-Frame-Options',value:'DENY'},
    {key:'Content-Security-Policy',value:"frame-src https://www.youtube-nocookie.com https://docs.google.com https://drive.google.com; media-src 'self' blob:"},
    {key:'Permissions-Policy',value:'camera=(), microphone=(self), geolocation=()'}
  ]}]; }
};
export default config;
