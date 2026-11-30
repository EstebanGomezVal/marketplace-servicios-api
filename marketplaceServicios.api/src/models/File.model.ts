import { Schema, model, type InferSchemaType } from 'mongoose';
import { ALLOWED_IMAGE_MIMES } from '../constants/uploads';

/*
 * Metadatos de archivos guardados en el storage (S3/R2). El binario NUNCA se guarda
 * en Mongo ni en el disco del servidor; aquí solo vive la referencia (key).
 *  - key: "suppliers/<proveedorId>/<uuid>.<ext>" (nunca el filename del usuario)
 *  - owner: usuario que subió el archivo (el dueño del proveedor o un admin)
 *  - supplier: proveedor al que pertenece la foto (permisos = dueño del proveedor o admin)
 *  - isDeleted: soft delete; al borrar también se elimina el objeto del storage
 */
const fileSchema = new Schema({
    key: { type: String, required: true, unique: true },
    originalName: { type: String, required: true, maxlength: 255 },
    mimeType: { type: String, required: true, enum: ALLOWED_IMAGE_MIMES },
    size: { type: Number, required: true, min: 1 },
    owner: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true },
    supplier: { type: Schema.Types.ObjectId, ref: 'Proveedor', required: true },
    isDeleted: { type: Boolean, default: false }
}, {
    timestamps: true,
    toJSON: {
        transform: (_doc, ret: Record<string, unknown>) => {
            delete ret.__v;
            return ret;
        }
    }
});

fileSchema.index({ supplier: 1, isDeleted: 1, createdAt: -1 });

export type FileDoc = InferSchemaType<typeof fileSchema>;

const fileModel = model('File', fileSchema);

export default fileModel;
