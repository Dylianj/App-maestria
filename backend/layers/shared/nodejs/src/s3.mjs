// Re-exporta SDK S3 desde /opt/nodejs/node_modules para resolución ESM garantizada en Node.js 20.
// Importado exclusivamente por maestrias-evidences-s3-prod (única Lambda con rol IAM sobre S3).
export { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
export { getSignedUrl } from '@aws-sdk/s3-request-presigner';
