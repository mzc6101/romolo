// Next.js caches finished optimized images on disk. Retaining libvips operations
// as well holds large decoded source images in memory between requests.
require('sharp').cache(false);
