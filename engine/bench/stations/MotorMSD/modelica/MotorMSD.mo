model MotorMSD "DC motor driving a mass-spring-damper through a rack and pinion"
  parameter Modelica.Units.SI.Resistance R = 1 "Armature resistance";
  parameter Modelica.Units.SI.Inductance L = 0.01 "Armature inductance";
  parameter Real kt(unit = "N.m/A") = 0.05 "Motor constant";
  parameter Modelica.Units.SI.Inertia J = 1e-4 "Rotor inertia";
  parameter Modelica.Units.SI.Length r = 0.01 "Pinion radius";
  parameter Modelica.Units.SI.Mass m = 1 "Mass";
  parameter Modelica.Units.SI.TranslationalSpringConstant ks = 100 "Spring stiffness";
  parameter Modelica.Units.SI.TranslationalDampingConstant b = 2 "Damping";
  Modelica.Electrical.Analog.Sources.SignalVoltage V1 annotation(
    Placement(visible = true, transformation(origin = {-60, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Resistor R1(R = R) annotation(
    Placement(visible = true, transformation(origin = {-30, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Inductor L1(L = L, i(start = 0, fixed = true)) annotation(
    Placement(visible = true, transformation(origin = {0, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.RotationalEMF emf(k = kt) annotation(
    Placement(visible = true, transformation(origin = {30, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Electrical.Analog.Basic.Ground G1 annotation(
    Placement(visible = true, transformation(origin = {-60, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Rotational.Components.Inertia rotor(J = J) annotation(
    Placement(visible = true, transformation(origin = {60, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.IdealGearR2T pinion(ratio = 1/r) annotation(
    Placement(visible = true, transformation(origin = {90, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.Mass mass(m = m, s(start = 0, fixed = true), v(start = 0, fixed = true)) annotation(
    Placement(visible = true, transformation(origin = {120, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.SpringDamper sd(c = ks, d = b) annotation(
    Placement(visible = true, transformation(origin = {150, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Components.Fixed wall annotation(
    Placement(visible = true, transformation(origin = {180, 40}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Sensors.PositionSensor xs annotation(
    Placement(visible = true, transformation(origin = {120, 0}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Mechanics.Translational.Sensors.SpeedSensor vs annotation(
    Placement(visible = true, transformation(origin = {120, -30}, extent = {{-10, -10}, {10, 10}})));
  Modelica.Blocks.Interfaces.RealInput u(unit = "V") "Motor voltage" annotation(
    Placement(visible = true, transformation(origin = {-100, 40}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{-120, -10}, {-100, 10}})));
  Modelica.Blocks.Interfaces.RealOutput x(unit = "m") "Mass position" annotation(
    Placement(visible = true, transformation(origin = {160, 0}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{100, 20}, {120, 40}})));
  Modelica.Blocks.Interfaces.RealOutput v(unit = "m/s") "Mass speed" annotation(
    Placement(visible = true, transformation(origin = {160, -30}, extent = {{-10, -10}, {10, 10}}), iconTransformation(extent = {{100, -40}, {120, -20}})));
  Real i(unit = "A") = L1.i "Armature current";
equation
  connect(u, V1.v);
  connect(V1.p, R1.p);
  connect(R1.n, L1.p);
  connect(L1.n, emf.p);
  connect(emf.n, V1.n);
  connect(G1.p, V1.n);
  connect(emf.flange, rotor.flange_a);
  connect(rotor.flange_b, pinion.flangeR);
  connect(pinion.flangeT, mass.flange_a);
  connect(mass.flange_b, sd.flange_a);
  connect(sd.flange_b, wall.flange);
  connect(xs.flange, mass.flange_b);
  connect(vs.flange, mass.flange_b);
  connect(xs.s, x);
  connect(vs.v, v);
end MotorMSD;
