import { Schema, model } from 'mongoose';

const proveedorSchema = new Schema({
    usuario: { type: Schema.Types.ObjectId, ref: 'Usuario', required: true, unique: true },
    descripcion: { type: String, required: true },
    experienciaAnios: { type: Number, required: true, min: 0 },
    zonaCobertura: [{ type: String }],
    fotosTrabajos: [{ type: String }],
    disponible: { type: Boolean, default: true },
    // Solo la llena POST /suppliers/:id/geocode (Nominatim); no se acepta en el body de alta/edición
    ubicacion: {
        type: new Schema({
            lat: { type: Number, required: true, min: -90, max: 90 },
            lng: { type: Number, required: true, min: -180, max: 180 },
            displayName: { type: String },
            query: { type: String },          // texto que se geocodificó
            geocodedAt: { type: Date, required: true }
        }, { _id: false }),
        default: undefined
    },
    isDeleted: { type: Boolean, default: false }
}, {
    timestamps: true
});

const proveedorModel = model('Proveedor', proveedorSchema);

export default proveedorModel;