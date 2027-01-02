import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsNotEmpty, IsNumber, IsOptional, IsPositive, IsString, ValidateIf } from 'class-validator';
import { BodyType, VehicleType } from './create-listing.dto';
import type { DamageModelIntent } from '../../damage/damage-model-version';

/** Confirmed import fields are separate from the untrusted scrape preview. */
export class ImportListingDto {
    @ApiProperty({ description: 'Marketplace listing URL to import' })
    @IsString()
    @IsNotEmpty()
    url: string;

    @ApiProperty({ description: 'Seller-confirmed asking price in GBP' })
    @Type(() => Number)
    @IsNumber()
    @IsPositive()
    price: number;

    @ApiProperty({ description: 'Motor-vehicle registration. Touring caravans use the single VIN/CRiS flow.' })
    @IsString()
    @IsNotEmpty()
    vrm: string;

    @ApiProperty({ required: false })
    @IsOptional()
    @IsString()
    badgeTier?: string;

    @ApiProperty({ required: false })
    @IsOptional()
    @IsString()
    title?: string;

    @ApiProperty({ enum: ['V2_FRESH', 'LEGACY'], required: false })
    @ValidateIf((_object, value) => value !== undefined)
    @IsIn(['V2_FRESH', 'LEGACY'])
    damageModelIntent?: DamageModelIntent;

    @ApiProperty({ enum: VehicleType, required: false, description: 'Seller-confirmed vehicle class; required for a genuinely new V2_FRESH import.' })
    @ValidateIf((_object, value) => value !== undefined)
    @IsEnum(VehicleType)
    vehicleType?: keyof typeof VehicleType;

    @ApiProperty({ enum: BodyType, required: false, description: 'Seller-confirmed canonical body type. Omit for MOTORCYCLE.' })
    @ValidateIf((_object, value) => value !== undefined)
    @IsEnum(BodyType)
    bodyType?: keyof typeof BodyType;
}
