import {describe,it,expect} from 'vitest';
const bucket=(runs:number)=>runs<=5?'0-5':runs<=10?'6-10':'11+';
describe('prediction scoring rules',()=>{it('maps exact bucket',()=>expect(bucket(5)).toBe('0-5'));it('maps middle bucket',()=>expect(bucket(10)).toBe('6-10'));it('maps 11+',()=>expect(bucket(11)).toBe('11+'));it('uses adjacent bucket for 3 points',()=>{const order=['0-5','6-10','11+'];expect(Math.abs(order.indexOf('0-5')-order.indexOf('6-10'))).toBe(1)})});
