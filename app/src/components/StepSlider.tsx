import { View } from "nsh";
import { Slider } from "nsh/base";
import { ACCENT, palette } from "../theme";

export function StepSlider(props:{label:string;steps:number;index:number;onChange:(i:number)=>void}) {
  const change=({value}:{value:number|[number,number]})=>{
    if(typeof value==="number") props.onChange(Math.max(0,Math.min(props.steps-1,Math.round(value))));
  };
  return <View style={{paddingHorizontal:12}}>
    <Slider min={0} max={props.steps-1} step={1} value={Math.max(0,props.index)}
      accessibilityLabel={props.label} onChange={change} onChangeEnd={change}
      style={{height:30,width:"100%"}} trackStyle={{height:30,width:"100%",justifyContent:"center"}}
      indicatorStyle={{height:5,width:"100%",borderRadius:3,backgroundColor:palette().inputBorder}}
      rangeStyle={{height:5,borderRadius:3,backgroundColor:ACCENT}}
      thumbStyle={{width:18,height:18,borderRadius:9,borderWidth:3,borderColor:ACCENT,backgroundColor:palette().panel}}/>
  </View>;
}
