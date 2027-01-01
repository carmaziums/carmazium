import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class UpdateStatusDto {
    @ApiProperty({ enum: ['DRAFT', 'ACTIVE', 'SOLD', 'WITHDRAWN'], description: 'New status for the listing', example: 'ACTIVE' })
    @IsNotEmpty()
    @IsEnum(['DRAFT', 'ACTIVE', 'SOLD', 'WITHDRAWN'])
    status: 'DRAFT' | 'ACTIVE' | 'SOLD' | 'WITHDRAWN';

    @ApiProperty({ description: 'Buyer UK postcode (optional, recorded for analytics when marking as SOLD)', example: 'SW1A 1AA', required: false })
    @IsOptional()
    @IsString()
    @Matches(/^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i, { message: 'Invalid UK postcode format' })
    buyerPostcode?: string;

    @ApiProperty({ description: 'Optional buyer name for a completed retail sale', required: false })
    @Transform(({ value }) => typeof value === 'string' ? value.trim() || undefined : value)
    @IsOptional()
    @IsString()
    @MaxLength(120)
    buyerName?: string;

    @ApiProperty({ description: 'Optional buyer email for a completed retail sale', required: false })
    @Transform(({ value }) => typeof value === 'string' ? value.trim() || undefined : value)
    @IsOptional()
    @IsEmail()
    @MaxLength(254)
    buyerEmail?: string;
}
