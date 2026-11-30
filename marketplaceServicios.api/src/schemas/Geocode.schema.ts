import { z } from 'zod';

// Body opcional de POST /suppliers/:id/geocode
export const geocodeSupplierSchema = z
    .object({
        query: z
            .string({ message: 'query debe ser texto' })
            .trim()
            .min(3, { message: 'query debe tener al menos 3 caracteres' })
            .max(200, { message: 'query no puede superar 200 caracteres' })
            .optional()
    })
    .optional();

export type GeocodeSupplierInput = z.infer<typeof geocodeSupplierSchema>;
