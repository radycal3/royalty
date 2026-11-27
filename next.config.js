/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // Las fotos de la carta se suben por server action (hasta 5 MB + overhead).
    serverActions: { bodySizeLimit: '6mb' },
  },
}

module.exports = nextConfig
